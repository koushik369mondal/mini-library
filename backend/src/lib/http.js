export class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export const json = (statusCode, data) => ({
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
});

export const ok = (data) => json(200, data);
export const created = (data) => json(201, data);

export function parseBody(event) {
    if (!event.body) return {};
    const raw = event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf8')
        : event.body;
    try {
        return JSON.parse(raw);
    } catch {
        throw new HttpError(400, 'Request body must be valid JSON');
    }
}

// One Lambda serves several routes. API Gateway (HTTP API, payload v2)
// tells us which one in event.routeKey, e.g. "PATCH /loans/{id}".
export function router(routes) {
    return async (event) => {
        const route = routes[event.routeKey];
        if (!route) return json(404, { message: `No route for ${event.routeKey}` });
        try {
            return await route(event);
        } catch (err) {
            if (err instanceof HttpError) return json(err.status, { message: err.message });
            console.error(err); // shows up in CloudWatch Logs
            return json(500, { message: 'Something went wrong. Please try again.' });
        }
    };
}