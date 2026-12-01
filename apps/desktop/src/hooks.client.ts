import type { HandleClientError } from '@sveltejs/kit/hooks';

export const handleError: HandleClientError = async ({ error, kind }) => {
    // Log errors for debugging but don't auto-redirect to avoid loops
    const status = kind === 'unknown' ? 'unknown' : error.status;
    console.error(`Error ${status}:`, error);

    return {
        message: 'An error occurred',
    };
};
