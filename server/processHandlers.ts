const seenUnhandledMessages = new Set<string>();

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err ?? 'Unknown error');
}

export function isRecoverableGoogleAuthError(err: unknown): boolean {
  const msg = formatErrorMessage(err);
  return (
    msg.includes('Could not load the default credentials') ||
    msg.includes('Unable to read the credential file') ||
    msg.includes('UNAUTHENTICATED') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('metadata.google.internal') ||
    msg.includes('MetadataLookupWarning')
  );
}

let registered = false;

export function registerProcessHandlers(): void {
  if (registered) return;
  registered = true;

  process.on('unhandledRejection', (reason) => {
    const message = formatErrorMessage(reason);
    if (!seenUnhandledMessages.has(message)) {
      seenUnhandledMessages.add(message);
      console.error('[unhandledRejection]', message);
    }
  });

  process.on('uncaughtException', (err) => {
    const message = formatErrorMessage(err);
    console.error('[uncaughtException]', message);
    if (isRecoverableGoogleAuthError(err)) {
      return;
    }
    process.exit(1);
  });
}

registerProcessHandlers();
