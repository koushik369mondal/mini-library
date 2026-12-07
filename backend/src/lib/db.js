import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';

// Created once per Lambda container (outside the handler) so warm calls reuse connections.
export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
});

export const s3 = new S3Client({});

export const T = {
    users: process.env.USERS_TABLE,
    books: process.env.BOOKS_TABLE,
    loans: process.env.LOANS_TABLE,
};

export const UPLOADS_BUCKET = process.env.UPLOADS_BUCKET;

// Read every page of a Scan (DynamoDB returns at most 1 MB per call).
// Fine for a few hundred items; for big tables use a Query on an index instead.
export async function scanAll(TableName) {
    const items = [];
    let ExclusiveStartKey;
    do {
        const res = await ddb.send(new ScanCommand({ TableName, ExclusiveStartKey }));
        if (res.Items) items.push(...res.Items);
        ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
}