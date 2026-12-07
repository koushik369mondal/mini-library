import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
    BatchWriteCommand,
    DynamoDBDocumentClient,
    PutCommand,
} from '@aws-sdk/lib-dynamodb';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const USERS_TABLE = process.env.USERS_TABLE;
const BOOKS_TABLE = process.env.BOOKS_TABLE;
const ADMIN_MOBILE = process.env.ADMIN_MOBILE || '9000000001';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@1234';

if (!USERS_TABLE || !BOOKS_TABLE) {
    console.error('Missing USERS_TABLE or BOOKS_TABLE environment variables');
    process.exit(1);
}

const CATEGORIES = [
    'Fiction',
    'Science',
    'Technology',
    'History',
    'Business',
    'Self-Help',
    'Kids',
    'Biography',
];

const ADJECTIVES = [
    'Ancient',
    'Bright',
    'Clever',
    'Dark',
    'Electric',
    'Forgotten',
    'Golden',
    'Hidden',
    'Infinite',
    'Quiet',
];

const NOUNS = [
    'Algorithm',
    'Bridge',
    'Code',
    'Dream',
    'Empire',
    'Forest',
    'Garden',
    'Harbour',
    'Island',
    'Journey',
    'Kingdom',
    'Lantern',
    'Mind',
    'Monsoon',
    'Network',
    'Ocean',
    'Pattern',
    'River',
    'Signal',
    'Voyage',
];

const AUTHORS = [
    'Kavya Shah',
    'Rohan Mehta',
    'Asha Kulkarni',
    'Vikram Rao',
    'Neha Verma',
    'Arjun Nair',
    'Priya Menon',
    'Siddharth Joshi',
];

const now = new Date().toISOString();
const books = [];
let idx = 0;

for (const adj of ADJECTIVES) {
    for (const noun of NOUNS) {
        const totalCopies = (idx % 4) + 2; // 2 to 5 copies per book
        books.push({
            bookId: randomUUID(),
            title: `The ${adj} ${noun}`,
            author: AUTHORS[idx % AUTHORS.length],
            category: CATEGORIES[idx % CATEGORIES.length],
            totalCopies,
            availableCopies: totalCopies,
            createdAt: now,
            updatedAt: now,
        });
        idx++;
    }
}

async function batchWrite(items) {
    let requests = items.map((Item) => ({ PutRequest: { Item } }));
    while (requests.length) {
        const res = await ddb.send(
            new BatchWriteCommand({
                RequestItems: { [BOOKS_TABLE]: requests },
            })
        );
        requests = res.UnprocessedItems?.[BOOKS_TABLE] ?? [];
        if (requests.length) {
            await new Promise((r) => setTimeout(r, 500));
        }
    }
}

for (let i = 0; i < books.length; i += 25) {
    await batchWrite(books.slice(i, i + 25));
}
console.log(`Inserted ${books.length} books`);

const adminUser = {
    mobile: ADMIN_MOBILE,
    name: 'Library Admin',
    role: 'admin',
    passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 10),
    createdAt: now,
};

await ddb.send(
    new PutCommand({
        TableName: USERS_TABLE,
        Item: adminUser,
    })
);
console.log(`Admin ready: ${ADMIN_MOBILE}`);