import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import type { Stack } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { fnArn, pfx, presentFlowName, studioFlowName } from '../names.ts';
import type { AppEnv } from '../names.ts';

/**
 * U3e part 2: studio フロー / present フロー（Standard）。入力は MessageEnvelope（先頭の Pass が {envelope} に包む）。
 * 実行名は backend が付ける（studio・present とも payload.jobId）。
 * - task の入力は {step, envelope}（fail は {step:'fail', envelope, error}）。Retry は Lambda のサービス例外に 1 回だけ（指数）。
 * - どの task も Catch（States.ALL＝タイムアウト含む）→ fail step。fail 後は実行を正常終了させる（失敗は DB に記録される。実行が Failed / TimedOut になるのは fail step 自体の失敗か全体のタイムアウトだけ＝警報の対象）。
 * - Map の同時数: studio 3・present 2。stg のアカウント上限は 10 で render に予約を置けないため、render の同時呼び出しを上限の内側に収める。
 */
export const STUDIO_MAP_CONCURRENCY = 3;
export const PRESENT_MAP_CONCURRENCY = 2;
export const FLOW_TIMEOUT = Duration.seconds(1800);
export const TASK_TIMEOUT_SECONDS = 900;
export const SERVICE_ERRORS = ['Lambda.ServiceException', 'Lambda.AWSLambdaException', 'Lambda.SdkClientException', 'Lambda.TooManyRequestsException'];

type Alarm = (id: string, name: string, metric: cloudwatch.IMetric) => unknown;

class Flow {
  readonly done: sfn.Succeed;
  private readonly fn: lambda.IFunction;
  private readonly s: Stack;
  readonly name: string;
  constructor(s: Stack, name: string, worker: 'studioWorker' | 'presentWorker', env: AppEnv) {
    this.s = s; this.name = name;
    this.fn = lambda.Function.fromFunctionArn(s, `${name}Worker`, fnArn(env, worker));
    this.done = new sfn.Succeed(s, `${name}Done`);
  }
  retry(t: tasks.LambdaInvoke): sfn.TaskStateBase { return t.addRetry({ errors: SERVICE_ERRORS, maxAttempts: 1, interval: Duration.seconds(2), backoffRate: 2 }); }
  /** {step, envelope} を worker へ。結果は $.out.{step} */
  task(step: string, seconds = TASK_TIMEOUT_SECONDS): sfn.TaskStateBase {
    return this.retry(new tasks.LambdaInvoke(this.s, `${this.name}-${step}`, {
      lambdaFunction: this.fn, stateName: `${this.name}-${step}`, payloadResponseOnly: true, retryOnServiceExceptions: false,
      payload: sfn.TaskInput.fromObject({ step, envelope: sfn.JsonPath.objectAt('$.envelope') }),
      resultPath: `$.out.${step}`, taskTimeout: sfn.Timeout.duration(Duration.seconds(seconds)),
    }));
  }
  /** t の Catch → fail step → after（無ければ実行の正常終了） */
  guard<T extends sfn.State & { addCatch(h: sfn.IChainable, p: sfn.CatchProps): unknown }>(t: T, tag: string, after?: sfn.IChainable): T {
    const f = this.retry(new tasks.LambdaInvoke(this.s, `${this.name}-fail-${tag}`, {
      lambdaFunction: this.fn, stateName: `${this.name}-fail-${tag}`, payloadResponseOnly: true, retryOnServiceExceptions: false,
      payload: sfn.TaskInput.fromObject({ step: 'fail', envelope: sfn.JsonPath.objectAt('$.envelope'), error: sfn.JsonPath.objectAt('$.error') }),
      resultPath: sfn.JsonPath.DISCARD, taskTimeout: sfn.Timeout.duration(Duration.seconds(120)),
    }));
    t.addCatch(f.next(after ?? this.done), { errors: ['States.ALL'], resultPath: '$.error' });
    return t;
  }
  /** Map の項目を envelope.payload へ浅く合わせた {envelope, v} を作る 2 つの Pass（envelope の他の項目・payload の他の項目はそのまま残る） */
  itemEnvelope(tag: string): sfn.Chain {
    const p1 = new sfn.Pass(this.s, `${this.name}-item-${tag}-1`, { parameters: { base: sfn.JsonPath.objectAt('$.base'), v: sfn.JsonPath.objectAt('$.v'), p2: { payload: sfn.JsonPath.stringAt('States.JsonMerge($.base.payload, $.v, false)') } } });
    const p2 = new sfn.Pass(this.s, `${this.name}-item-${tag}-2`, { parameters: { envelope: sfn.JsonPath.stringAt('States.JsonMerge($.base, $.p2, false)'), v: sfn.JsonPath.objectAt('$.v') } });
    return sfn.Chain.start(p1).next(p2);
  }
}

export function buildWorkerFlows(s: Stack, env: AppEnv, o: { alarm: Alarm; removal: RemovalPolicy }): { studio: sfn.StateMachine; present: sfn.StateMachine } {
  const p = pfx(env);
  const wrap = (f: Flow) => new sfn.Pass(s, `${f.name}Wrap`, { parameters: { envelope: sfn.JsonPath.objectAt('$') } });
  const machine = (f: Flow, id: string, name: string, body: sfn.IChainable) => {
    const sm = new sfn.StateMachine(s, id, {
      stateMachineName: name, stateMachineType: sfn.StateMachineType.STANDARD, definitionBody: sfn.DefinitionBody.fromChainable(body),
      role: new iam.Role(s, `${f.name}FlowRole`, { roleName: `${p}-sfn-${f.name.toLowerCase()}`, assumedBy: new iam.ServicePrincipal('states.amazonaws.com') }),
      timeout: FLOW_TIMEOUT, removalPolicy: o.removal,
    });
    // 失敗（fail step 自体の失敗）とタイムアウトを 1 本の警報に
    o.alarm(`${id}FailedAlarm`, `${name}-failed`, new cloudwatch.MathExpression({ expression: 'f + t', period: Duration.minutes(5), usingMetrics: { f: sm.metricFailed({ period: Duration.minutes(5) }), t: sm.metricTimedOut({ period: Duration.minutes(5) }) } }));
    return sm;
  };

  // ---- studio: brief → Map(variants, 3) generate → finish
  const st = new Flow(s, 'Studio', 'studioWorker', env);
  const genDone = new sfn.Pass(s, 'Studio-item-done');
  const gen = st.guard(st.task('generate'), 'generate', genDone).next(genDone); // Map の中: Catch → fail step（envelope は項目つき。どの variant を失敗にするかは backend の fail step が決める）→ この項目は終わり（他の項目は続く）
  const studioMap = new sfn.Map(s, 'Studio-variants', {
    stateName: 'Studio-variants', itemsPath: '$.envelope.payload.variants', maxConcurrency: STUDIO_MAP_CONCURRENCY, resultPath: sfn.JsonPath.DISCARD,
    itemSelector: { base: sfn.JsonPath.objectAt('$.envelope'), v: { variant: sfn.JsonPath.stringAt('$$.Map.Item.Value') } },
  });
  studioMap.itemProcessor(st.itemEnvelope('gen').next(gen));
  const finish = st.guard(st.task('finish', 300), 'finish');
  const brief = st.guard(st.task('brief'), 'brief');
  brief.next(st.guard(studioMap, 'map')).next(finish).next(st.done);
  const studio = machine(st, 'StudioFlow', studioFlowName(env), wrap(st).next(brief));

  // ---- present: start →（flow=variants なら targets はそのまま／それ以外は brief）→ Map(targets, 2)[image2html(900s) → after → check（mobile=false のときだけ）] → finalize
  const pr = new Flow(s, 'Present', 'presentWorker', env);
  const iterDone = new sfn.Pass(s, 'Present-item-done');
  const check = pr.guard(pr.task('check'), 'check', iterDone).next(iterDone);
  const after = pr.guard(pr.task('after'), 'after', iterDone).next(new sfn.Choice(s, 'Present-pc?').when(sfn.Condition.booleanEquals('$.v.mobile', false), check).otherwise(iterDone));
  const i2h = pr.guard(pr.task('image2html'), 'image2html', iterDone).next(after);
  const targetsMap = new sfn.Map(s, 'Present-targets', {
    stateName: 'Present-targets', itemsPath: '$.targets', maxConcurrency: PRESENT_MAP_CONCURRENCY, resultPath: sfn.JsonPath.DISCARD,
    itemSelector: { base: sfn.JsonPath.objectAt('$.envelope'), v: { index: sfn.JsonPath.numberAt('$$.Map.Item.Value.index'), mobile: sfn.JsonPath.objectAt('$$.Map.Item.Value.mobile'), attempt: sfn.JsonPath.numberAt('$$.Map.Item.Value.attempt') } },
  });
  targetsMap.itemProcessor(pr.itemEnvelope('t').next(i2h));
  const finalize = pr.guard(pr.task('finalize', 300), 'finalize').next(pr.done);
  const mapT = pr.guard(targetsMap, 'map').next(finalize);
  const fromStart = new sfn.Pass(s, 'Present-targets-from-start', { parameters: { envelope: sfn.JsonPath.objectAt('$.envelope'), targets: sfn.JsonPath.objectAt('$.out.start.targets') } }).next(mapT);
  const fromBrief = new sfn.Pass(s, 'Present-targets-from-brief', { parameters: { envelope: sfn.JsonPath.objectAt('$.envelope'), targets: sfn.JsonPath.objectAt('$.out.brief.targets') } }).next(mapT);
  const briefT = pr.guard(pr.task('brief'), 'brief').next(new sfn.Choice(s, 'Present-brief-ok?')
    .when(sfn.Condition.and(sfn.Condition.stringEquals('$.out.brief.outcome', 'failed')), pr.done)
    .when(sfn.Condition.isPresent('$.out.brief.targets'), fromBrief).otherwise(pr.done));
  const startT = pr.guard(pr.task('start', 300), 'start').next(new sfn.Choice(s, 'Present-start-ok?')
    .when(sfn.Condition.and(sfn.Condition.stringEquals('$.out.start.outcome', 'ok'), sfn.Condition.stringEquals('$.out.start.flow', 'variants')), fromStart)
    .when(sfn.Condition.stringEquals('$.out.start.outcome', 'ok'), briefT)
    .otherwise(pr.done));
  const present = machine(pr, 'PresentFlow', presentFlowName(env), wrap(pr).next(startT));
  return { studio, present };
}
