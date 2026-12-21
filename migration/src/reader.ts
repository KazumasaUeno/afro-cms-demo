// Target reader for reconcile / chain-check: DynamoDB Scan (both tables, consistent, paginated) + S3 List/Get of the data bucket.
// Injectable: reconcile only needs a `() => Promise<Target>`. Real AWS is never touched in this repo's tests (aws-sdk-client-mock).
import { ScanCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, ListObjectsV2Command, type S3Client } from '@aws-sdk/client-s3';
import type { AwsAllowlist } from './aws.ts';
import { TABLES } from './keys.ts';
import type { Target } from './reconcile.ts';
import type { Out } from './transform.ts';

export type TargetReader = () => Promise<Target>;

export function awsTargetReader(ddb: DynamoDBDocumentClient, s3: S3Client, allow: AwsAllowlist): TargetReader {
  return async () => {
    const items: Out[] = [];
    for (const [logical, physical] of [[TABLES.main, allow.mainTable], [TABLES.audit, allow.auditTable]] as const) {
      let key: Record<string, any> | undefined;
      do {
        const r = await ddb.send(new ScanCommand({ TableName: physical, ConsistentRead: true, ExclusiveStartKey: key }));
        for (const it of r.Items ?? []) items.push({ table: logical, item: it as Out['item'] });
        key = r.LastEvaluatedKey;
      } while (key);
    }
    const objs = new Map<string, Buffer>(); const sha = new Map<string, string>();
    let token: string | undefined;
    do {
      const l = await s3.send(new ListObjectsV2Command({ Bucket: allow.dataBucket, ContinuationToken: token }));
      for (const c of l.Contents ?? []) {
        if (!c.Key) continue;
        const g = await s3.send(new GetObjectCommand({ Bucket: allow.dataBucket, Key: c.Key }));
        objs.set(c.Key, Buffer.from(await g.Body!.transformToByteArray()));
        if (g.Metadata?.sha256) sha.set(c.Key, g.Metadata.sha256);
      }
      token = l.IsTruncated ? l.NextContinuationToken : undefined;
    } while (token);
    return { items, s3: objs, s3sha: sha };
  };
}
