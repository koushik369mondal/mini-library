import { randomUUID } from 'node:crypto';
import {
    GetCommand,
    QueryCommand,
    TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { ddb, scanAll, T } from '../lib/db.js';
import { created, HttpError, ok, parseBody, router } from '../lib/http.js';
import { requireAdmin, requireUser } from '../lib/auth.js';
import { FLOW, paginate } from '../lib/rules.js';

const failedAt = (err, idx) =>
    err.CancellationReasons?.[idx]?.Code === 'ConditionalCheckFailed';

const conflicted = (err) =>
    err.CancellationReasons?.some((r) => r.Code === 'TransactionConflict');

// POST /loans { bookId } -> creates a loan in REQUESTED and reserves one copy
async function requestLoan(event) {
    const user = requireUser(event);
    const { bookId } = parseBody(event);
    if (typeof bookId !== 'string' || !bookId) {
        throw new HttpError(400, 'bookId is required');
    }

    const [{ Item: book }, { Item: member }] = await Promise.all([
        ddb.send(new GetCommand({ TableName: T.books, Key: { bookId } })),
        ddb.send(new GetCommand({ TableName: T.users, Key: { mobile: user.mobile } })),
    ]);

    if (!book) throw new HttpError(404, 'Book not found');
    if (!member?.idProofKey) {
        throw new HttpError(400, 'Upload your ID proof before borrowing');
    }
    if (member.activeBooks?.has(bookId)) {
        throw new HttpError(409, 'You already have an active loan for this book');
    }
    if (book.availableCopies < 1) {
        throw new HttpError(409, 'No Copies Available');
    }

    const now = new Date().toISOString();
    const loan = {
        loanId: randomUUID(),
        bookId,
        bookTitle: book.title,
        mobile: user.mobile,
        memberName: user.name,
        status: 'REQUESTED',
        createdAt: now,
        updatedAt: now,
        history: [{ status: 'REQUESTED', at: now, by: user.mobile }],
    };

    try {
        await ddb.send(new TransactWriteCommand({
            TransactItems: [
                {
                    Update: {
                        TableName: T.books,
                        Key: { bookId },
                        UpdateExpression: 'SET availableCopies = availableCopies - :one',
                        ConditionExpression: 'availableCopies >= :one',
                        ExpressionAttributeValues: { ':one': 1 },
                    },
                },
                {
                    Update: {
                        TableName: T.users,
                        Key: { mobile: user.mobile },
                        UpdateExpression: 'ADD activeBooks :bookSet',
                        ConditionExpression:
                            'attribute_exists(idProofKey) AND ' +
                            '(attribute_not_exists(activeBooks) OR NOT contains(activeBooks, :bookId))',
                        ExpressionAttributeValues: {
                            ':bookSet': new Set([bookId]),
                            ':bookId': bookId,
                        },
                    },
                },
                {
                    Put: {
                        TableName: T.loans,
                        Item: loan,
                        ConditionExpression: 'attribute_not_exists(loanId)',
                    },
                },
            ],
        }));
    } catch (err) {
        if (err.name === 'TransactionCanceledException') {
            if (failedAt(err, 0)) throw new HttpError(409, 'No Copies Available');
            if (failedAt(err, 1)) {
                throw new HttpError(409, 'You already have an active loan for this book');
            }
            if (conflicted(err)) {
                throw new HttpError(409, 'Someone else is borrowing this book right now. Try again.');
            }
        }
        throw err;
    }

    return created({ loan });
}

// GET /loans/mine (member)
async function myLoans(event) {
    const user = requireUser(event);
    const res = await ddb.send(new QueryCommand({
        TableName: T.loans,
        IndexName: 'byMember',
        KeyConditionExpression: 'mobile = :m',
        ExpressionAttributeValues: { ':m': user.mobile },
        ScanIndexForward: false,
    }));
    return ok({ items: res.Items ?? [] });
}

// GET /loans?status=&page= (admin)
async function allLoans(event) {
    requireAdmin(event);
    const qs = event.queryStringParameters ?? {};
    let loans = await scanAll(T.loans);
    if (qs.status) {
        loans = loans.filter((l) => l.status === qs.status);
    }
    loans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return ok(paginate(loans, qs.page));
}

// PATCH /loans/{id} { status }
async function updateStatus(event) {
    const user = requireUser(event);
    const { status: next } = parseBody(event);
    if (!(next in FLOW)) throw new HttpError(400, 'Unknown status');

    const { Item: loan } = await ddb.send(new GetCommand({
        TableName: T.loans,
        Key: { loanId: event.pathParameters.id },
    }));
    if (!loan) throw new HttpError(404, 'Loan not found');

    const isAdmin = user.role === 'admin';
    const isOwner = loan.mobile === user.mobile;
    if (!isAdmin && !(isOwner && next === 'CANCELLED')) {
        throw new HttpError(403, 'Access Denied');
    }

    if (!FLOW[loan.status].includes(next)) {
        if (next === 'CANCELLED' && loan.status === 'ISSUED') {
            throw new HttpError(409, 'Cannot cancel: book already issued');
        }
        throw new HttpError(409, `Invalid status change: ${loan.status} -> ${next}`);
    }

    const now = new Date().toISOString();
    const items = [
        {
            Update: {
                TableName: T.loans,
                Key: { loanId: loan.loanId },
                UpdateExpression:
                    'SET #s = :next, updatedAt = :now, history = list_append(history, :entry)',
                ConditionExpression: '#s = :current',
                ExpressionAttributeNames: { '#s': 'status' },
                ExpressionAttributeValues: {
                    ':next': next,
                    ':current': loan.status,
                    ':now': now,
                    ':entry': [{ status: next, at: now, by: user.mobile }],
                },
            },
        },
    ];

    if (next === 'RETURNED' || next === 'CANCELLED') {
        items.push(
            {
                Update: {
                    TableName: T.books,
                    Key: { bookId: loan.bookId },
                    UpdateExpression: 'SET availableCopies = availableCopies + :one',
                    ConditionExpression: 'attribute_exists(bookId)',
                    ExpressionAttributeValues: { ':one': 1 },
                },
            },
            {
                Update: {
                    TableName: T.users,
                    Key: { mobile: loan.mobile },
                    UpdateExpression: 'DELETE activeBooks :bookSet',
                    ExpressionAttributeValues: { ':bookSet': new Set([loan.bookId]) },
                },
            }
        );
    }

    try {
        await ddb.send(new TransactWriteCommand({ TransactItems: items }));
    } catch (err) {
        if (err.name === 'TransactionCanceledException' && (failedAt(err, 0) || conflicted(err))) {
            throw new HttpError(409, 'This loan was just updated by someone else. Refresh and try again.');
        }
        throw err;
    }

    return ok({ loan: { ...loan, status: next, updatedAt: now } });
}

export const handler = router({
    'POST /loans': requestLoan,
    'GET /loans/mine': myLoans,
    'GET /loans': allLoans,
    'PATCH /loans/{id}': updateStatus,
});