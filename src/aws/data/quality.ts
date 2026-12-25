// AWS counterpart of stageCall (src/live/pages/LiveQualityData.tsx): build / quality callables -> REST (backend stages.ts approveBuild, build.ts, quality.ts).
//  * build submit sends no revision (the server accepts it absent); withdraw / reopen need the revision the caller SAW -> read the project first (the screens only have it for approve).
//  * quality complete / proxyComplete: {revision, editSeq, checksHash[, note]} as the screens build them; checks -> POST quality/checks; N/A -> PUT quality/na.
import { getApiClient } from '../auth/apiHolder';
import { dataBus, projectTag } from './bus';

type Raw = Record<string, unknown>;
const pick = (o: Raw, keys: string[]): Raw => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

export async function awsStageCall<O>(name: string, input: Raw): Promise<O> {
  const api = getApiClient();
  const pid = String(input.projectId ?? '');
  const base = `/projects/${encodeURIComponent(pid)}`;
  const done = (...k: string[]) => { for (const x of ['project', ...k]) dataBus.emit(projectTag(pid, x)); };
  switch (name) {
    case 'transitionBuild': {
      const action = String(input.action);
      let body: Raw;
      if (action === 'declare' || action === 'updateUrl') body = pick(input, ['stagingUrl']);
      else if (action === 'submit') body = {};
      else if (action === 'approve' || action === 'proxyApprove') body = pick(input, ['revision', 'stagingUrl', 'note']);
      else { // withdraw / reopen: the revision the server holds now (the screen does not carry it)
        const p = (await api.get<Raw>(base)).body;
        body = { revision: (p.build as { revision?: number } | undefined)?.revision ?? 0, ...pick(input, ['note']) };
      }
      const r = await api.send<O>('POST', `${base}/build:${action}`, { body });
      done('build', 'approvals');
      return r.body;
    }
    case 'checkQuality': {
      const r = await api.send<O>('POST', `${base}/quality/checks`, { body: pick(input, ['checklistVersion', 'ops', 'proxyClient']) });
      done('quality');
      return r.body;
    }
    case 'setQualityNa': {
      const r = await api.send<O>('PUT', `${base}/quality/na`, { body: pick(input, ['checklistVersion', 'itemIds', 'na', 'note']) });
      done('quality');
      return r.body;
    }
    case 'transitionQuality': {
      const action = String(input.action);
      const r = await api.send<O>('POST', `${base}/quality:${action}`, { body: pick(input, ['revision', 'editSeq', 'checksHash', 'note']) });
      done('quality', 'build', 'approvals');
      return r.body;
    }
    default: throw new Error(`awsStageCall: ${name} is not mapped`);
  }
}
