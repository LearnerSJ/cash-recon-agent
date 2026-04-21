import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  QueryCommand,
  UpdateCommand,
  DeleteCommand,
} from '@aws-sdk/lib-dynamodb';

// ---------------------------------------------------------------------------
// Table name constants
// ---------------------------------------------------------------------------

export const PIPELINE_STATE_TABLE = 'PipelineState';
export const STEP_EVENTS_TABLE = 'StepEvents';
export const AUDIT_LOG_TABLE = 'AuditLog';
export const SCHEMA_SNAPSHOTS_TABLE = 'SchemaSnapshots';
export const CONFIG_DRAFTS_TABLE = 'ConfigDrafts';
export const CHECKSUM_INDEX_TABLE = 'ChecksumIndex';

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

export interface DynamoDBClientConfig {
  region?: string;
  endpoint?: string;
}

/**
 * Creates a DynamoDBDocumentClient with configurable region and endpoint.
 * The endpoint option is useful for local testing (e.g. DynamoDB Local).
 */
export function createDynamoDBClient(
  config: DynamoDBClientConfig = {},
): DynamoDBDocumentClient {
  const baseClient = new DynamoDBClient({
    region: config.region ?? 'us-east-1',
    ...(config.endpoint ? { endpoint: config.endpoint } : {}),
  });

  return DynamoDBDocumentClient.from(baseClient, {
    marshallOptions: { removeUndefinedValues: true },
  });
}

// ---------------------------------------------------------------------------
// Default client instance
// ---------------------------------------------------------------------------

let defaultClient: DynamoDBDocumentClient | undefined;

function getClient(): DynamoDBDocumentClient {
  if (!defaultClient) {
    defaultClient = createDynamoDBClient();
  }
  return defaultClient;
}

/**
 * Replace the default client (useful for testing).
 */
export function setDefaultClient(client: DynamoDBDocumentClient): void {
  defaultClient = client;
}

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/**
 * Puts an item into the specified DynamoDB table.
 */
export async function putItem(
  tableName: string,
  item: Record<string, unknown>,
): Promise<void> {
  await getClient().send(new PutCommand({ TableName: tableName, Item: item }));
}

/**
 * Gets a single item from the specified DynamoDB table by key.
 * Returns `undefined` if the item does not exist.
 */
export async function getItem(
  tableName: string,
  key: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  const result = await getClient().send(
    new GetCommand({ TableName: tableName, Key: key }),
  );
  return result.Item as Record<string, unknown> | undefined;
}

/**
 * Queries items from the specified DynamoDB table using a key condition expression.
 */
export async function queryItems(
  tableName: string,
  keyCondition: string,
  expressionValues: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const result = await getClient().send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: keyCondition,
      ExpressionAttributeValues: expressionValues,
    }),
  );
  return (result.Items ?? []) as Record<string, unknown>[];
}

/**
 * Updates an item with optimistic locking on the `version` field.
 *
 * Increments the version counter and applies the provided updates only if the
 * current version in the table matches `currentVersion`.
 *
 * @throws ConditionalCheckFailedException if the version has changed since it
 *         was last read (optimistic lock conflict).
 */
export async function updateItemWithOptimisticLock(
  tableName: string,
  key: Record<string, unknown>,
  updates: Record<string, unknown>,
  currentVersion: number,
): Promise<void> {
  const updateParts: string[] = ['#ver = :newVersion'];
  const expressionNames: Record<string, string> = { '#ver': 'version' };
  const expressionValues: Record<string, unknown> = {
    ':currentVersion': currentVersion,
    ':newVersion': currentVersion + 1,
  };

  let idx = 0;
  for (const [field, value] of Object.entries(updates)) {
    const nameAlias = `#f${idx}`;
    const valueAlias = `:v${idx}`;
    expressionNames[nameAlias] = field;
    expressionValues[valueAlias] = value;
    updateParts.push(`${nameAlias} = ${valueAlias}`);
    idx++;
  }

  await getClient().send(
    new UpdateCommand({
      TableName: tableName,
      Key: key,
      UpdateExpression: `SET ${updateParts.join(', ')}`,
      ConditionExpression: '#ver = :currentVersion',
      ExpressionAttributeNames: expressionNames,
      ExpressionAttributeValues: expressionValues,
    }),
  );
}

/**
 * Deletes an item from the specified DynamoDB table by key.
 */
export async function deleteItem(
  tableName: string,
  key: Record<string, unknown>,
): Promise<void> {
  await getClient().send(
    new DeleteCommand({ TableName: tableName, Key: key }),
  );
}
