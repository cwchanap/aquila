import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleError } from '../hooks.client';

const event: Parameters<typeof handleError>[0]['event'] = {
    params: {},
    route: { id: null },
    url: new URL('https://aquila.test/'),
};

describe('handleError', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('logs the status for framework errors', async () => {
        const error = { status: 404, message: 'Not Found' };
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {});

        const result = await handleError({
            kind: 'framework',
            error,
            event,
        });

        expect(consoleError).toHaveBeenCalledWith('Error 404:', error);
        expect(result).toEqual({ message: 'An error occurred' });
    });

    it('logs unknown errors without reading a status', async () => {
        const error = new Error('boom');
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {});

        const result = await handleError({
            kind: 'unknown',
            error,
            event,
        });

        expect(consoleError).toHaveBeenCalledWith('Error unknown:', error);
        expect(result).toEqual({ message: 'An error occurred' });
    });
});
