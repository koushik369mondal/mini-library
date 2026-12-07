import { randomUUID } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, s3, T, UPLOADS_BUCKET } from '../lib/db.js';
import { HttpError, ok, parseBody, router } from '../lib/http.js';
import { requireAdmin, requireUser } from '../lib/auth.js';
import { isMobile, MAX_UPLOAD_BYTES, UPLOAD_TYPES } from '../lib/rules.js';

// POST /uploads/id-proof { contentType, size }
async function createUploadUrl(event) {
    const user = requireUser(event);
    const { contentType, size } = parseBody(event);
    const ext = UPLOAD_TYPES[contentType];
    if (!ext) throw new HttpError(400, 'Only PDF or JPG files are allowed');
    if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
        throw new HttpError(400, 'File must be 2 MB or smaller');
    }

    const key = `id-proofs/${user.mobile}/${randomUUID()}.${ext}`;
    const { url, fields } = await createPresignedPost(s3, {
        Bucket: UPLOADS_BUCKET,
        Key: key,
        Conditions: [
            ['content-length-range', 1, MAX_UPLOAD_BYTES],
            ['eq', '$Content-Type', contentType],
        ],
        Fields: { 'Content-Type': contentType },
        Expires: 300,
    });

    return ok({ url, fields, key });
}

// PUT /me/id-proof { key }
async function saveIdProof(event) {
    const user = requireUser(event);
    const { key } = parseBody(event);
    if (typeof key !== 'string' || !key.startsWith(`id-proofs/${user.mobile}/`)) {
        throw new HttpError(400, 'Invalid upload key');
    }

    try {
        await s3.send(new HeadObjectCommand({ Bucket: UPLOADS_BUCKET, Key: key }));
    } catch (err) {
        if (err.name === 'NotFound') {
            throw new HttpError(400, 'Upload not found. Please upload again.');
        }
        throw err;
    }

    await ddb.send(new UpdateCommand({
        TableName: T.users,
        Key: { mobile: user.mobile },
        UpdateExpression: 'SET idProofKey = :k, idProofAt = :now',
        ExpressionAttributeValues: { ':k': key, ':now': new Date().toISOString() },
    }));

    return ok({ hasIdProof: true });
}

// GET /admin/users/{mobile}/id-proof (admin)
async function getMemberIdProof(event) {
    requireAdmin(event);
    const mobile = event.pathParameters?.mobile;
    if (!isMobile(mobile)) throw new HttpError(400, 'Invalid mobile number');

    const { Item: member } = await ddb.send(new GetCommand({
        TableName: T.users,
        Key: { mobile },
    }));
    if (!member?.idProofKey) {
        throw new HttpError(404, 'Member has not uploaded an ID proof');
    }

    const url = await getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket: UPLOADS_BUCKET, Key: member.idProofKey }),
        { expiresIn: 300 }
    );

    return ok({ url });
}

export const handler = router({
    'POST /uploads/id-proof': createUploadUrl,
    'PUT /me/id-proof': saveIdProof,
    'GET /admin/users/{mobile}/id-proof': getMemberIdProof,
});