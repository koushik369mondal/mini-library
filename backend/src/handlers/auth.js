import bcrypt from 'bcryptjs';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, T } from '../lib/db.js';
import { created, HttpError, ok, parseBody, router } from '../lib/http.js';
import { requireUser, signToken } from '../lib/auth.js';
import { isMobile, text } from '../lib/rules.js';

const publicUser = (u) => ({
    mobile: u.mobile,
    name: u.name,
    role: u.role,
    hasIdProof: Boolean(u.idProofKey),
    activeBooks: u.activeBooks ? [...u.activeBooks] : [],
});

// POST /auth/register { name, mobile, password }
async function register(event) {
    const body = parseBody(event);
    const name = text(body.name, 'Name', 2, 60);
    if (!isMobile(body.mobile)) {
        throw new HttpError(400, 'Enter a valid 10-digit mobile number');
    }
    if (typeof body.password !== 'string' || body.password.length < 8) {
        throw new HttpError(400, 'Password must be at least 8 characters');
    }

    const user = {
        mobile: body.mobile,
        name,
        role: 'member',
        passwordHash: await bcrypt.hash(body.password, 10),
        createdAt: new Date().toISOString(),
    };

    try {
        await ddb.send(new PutCommand({
            TableName: T.users,
            Item: user,
            ConditionExpression: 'attribute_not_exists(mobile)',
        }));
    } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') {
            throw new HttpError(409, 'This mobile number is already registered');
        }
        throw err;
    }

    return created({ token: signToken(user), user: publicUser(user) });
}

// POST /auth/login { mobile, password }
async function login(event) {
    const { mobile, password } = parseBody(event);
    if (!isMobile(mobile) || typeof password !== 'string') {
        throw new HttpError(401, 'Invalid mobile number or password');
    }

    const { Item: user } = await ddb.send(new GetCommand({
        TableName: T.users,
        Key: { mobile },
    }));

    const valid = user && (await bcrypt.compare(password, user.passwordHash));
    if (!valid) {
        throw new HttpError(401, 'Invalid mobile number or password');
    }

    return ok({ token: signToken(user), user: publicUser(user) });
}

// GET /me
async function me(event) {
    const auth = requireUser(event);
    const { Item: user } = await ddb.send(new GetCommand({
        TableName: T.users,
        Key: { mobile: auth.mobile },
    }));
    if (!user) throw new HttpError(404, 'User not found');

    return ok({ user: publicUser(user) });
}

export const handler = router({
    'POST /auth/register': register,
    'POST /auth/login': login,
    'GET /me': me,
});