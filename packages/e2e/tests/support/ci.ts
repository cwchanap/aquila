export function isCiEnabled(value: string | undefined): boolean {
    if (value === undefined) return false;
    return !['', '0', 'false', 'no', 'off'].includes(
        value.trim().toLowerCase()
    );
}
