import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';

export const ddb = DynamoDBDocumentClient.from(
    new DynamoDBClient({}),
    { marshallOptions: { removeUndefinedValues: true } }
);

export const s3 = new S3Client({});

export const T = {
    users: process.env.USERS_TABLE,
    books: process.env.BOOKS_TABLE,
    loans: process.env.LOANS_TABLE
};

export const UPLOADS_BUCKET = process.env.UPLOADS_BUCKET;

export async function scanAll(tableName, params = {}) {
    const items = [];
    let ExclusiveStartKey;
    do {
        const res = await ddb.send(new ScanCommand({
            TableName: tableName,
            ExclusiveStartKey,
            ...params
        }));
        if (res.Items) items.push(...res.Items);
        ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
}
