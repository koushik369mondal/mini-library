import { randomUUID } from 'node:crypto';
import {
    DeleteCommand,
    GetCommand,
    PutCommand,
    UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { ddb, scanAll, T } from '../lib/db.js';
import { created, HttpError, ok, parseBody, router } from '../lib/http.js';
import { requireAdmin, requireUser } from '../lib/auth.js';
import { CATEGORIES, paginate, text, wholeNumber } from '../lib/rules.js';

function readBookForm(body) {
    const title = text(body.title, 'Title', 2, 120);
    const author = text(body.author, 'Author', 2, 80);
    if (!CATEGORIES.includes(body.category)) {
        throw new HttpError(400, `Category must be one of: ${CATEGORIES.join(', ')}`);
    }
    const totalCopies = wholeNumber(body.totalCopies, 'Total copies', 1, 1000);
    return { title, author, category: body.category, totalCopies };
}

async function getBook(bookId) {
    const { Item: book } = await ddb.send(new GetCommand({
        TableName: T.books,
        Key: { bookId },
    }));
    if (!book) throw new HttpError(404, 'Book not found');
    return book;
}

// GET /books?q=&category=&available=true&page=1
async function listBooks(event) {
    requireUser(event);
    const qs = event.queryStringParameters ?? {};
    const q = (qs.q ?? '').trim().toLowerCase();

    let books = await scanAll(T.books);
    if (q) {
        books = books.filter(
            (b) =>
                b.title.toLowerCase().includes(q) ||
                b.author.toLowerCase().includes(q)
        );
    }
    if (qs.category) {
        books = books.filter((b) => b.category === qs.category);
    }
    if (qs.available === 'true') {
        books = books.filter((b) => b.availableCopies > 0);
    }

    books.sort((a, b) => a.title.localeCompare(b.title));
    return ok(paginate(books, qs.page));
}

// GET /books/{id}
async function readBook(event) {
    requireUser(event);
    const book = await getBook(event.pathParameters.id);
    return ok({ book });
}

// POST /books (admin)
async function createBook(event) {
    requireAdmin(event);
    const form = readBookForm(parseBody(event));
    const now = new Date().toISOString();
    const book = {
        bookId: randomUUID(),
        ...form,
        availableCopies: form.totalCopies,
        createdAt: now,
        updatedAt: now,
    };

    await ddb.send(new PutCommand({
        TableName: T.books,
        Item: book,
        ConditionExpression: 'attribute_not_exists(bookId)',
    }));

    return created({ book });
}

// PUT /books/{id} (admin)
async function updateBook(event) {
    requireAdmin(event);
    const form = readBookForm(parseBody(event));
    const current = await getBook(event.pathParameters.id);
    const onLoan = current.totalCopies - current.availableCopies;

    if (form.totalCopies < onLoan) {
        throw new HttpError(
            409,
            `${onLoan} copies are on loan, so total copies cannot be less than ${onLoan}`
        );
    }

    const delta = form.totalCopies - current.totalCopies;

    try {
        const { Attributes } = await ddb.send(new UpdateCommand({
            TableName: T.books,
            Key: { bookId: current.bookId },
            UpdateExpression:
                'SET title = :title, author = :author, category = :category, ' +
                'totalCopies = :total, availableCopies = availableCopies + :delta, updatedAt = :now',
            ConditionExpression: 'totalCopies = :oldTotal AND availableCopies >= :minAvailable',
            ExpressionAttributeValues: {
                ':title': form.title,
                ':author': form.author,
                ':category': form.category,
                ':total': form.totalCopies,
                ':delta': delta,
                ':now': new Date().toISOString(),
                ':oldTotal': current.totalCopies,
                ':minAvailable': Math.max(0, -delta),
            },
            ReturnValues: 'ALL_NEW',
        }));

        return ok({ book: Attributes });
    } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') {
            throw new HttpError(409, 'This book changed while you were editing. Reload and try again.');
        }
        throw err;
    }
}

// DELETE /books/{id} (admin)
async function deleteBook(event) {
    requireAdmin(event);
    const current = await getBook(event.pathParameters.id);
    if (current.availableCopies !== current.totalCopies) {
        throw new HttpError(409, 'Cannot delete: some copies are currently on loan');
    }

    try {
        await ddb.send(new DeleteCommand({
            TableName: T.books,
            Key: { bookId: current.bookId },
            ConditionExpression: 'availableCopies = totalCopies',
        }));
    } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') {
            throw new HttpError(409, 'Cannot delete: some copies are currently on loan');
        }
        throw err;
    }

    return ok({ deleted: true });
}

export const handler = router({
    'GET /books': listBooks,
    'GET /books/{id}': readBook,
    'POST /books': createBook,
    'PUT /books/{id}': updateBook,
    'DELETE /books/{id}': deleteBook,
});