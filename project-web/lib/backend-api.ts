import 'server-only';

export class BackendApiError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BackendApiError';
  }
}
