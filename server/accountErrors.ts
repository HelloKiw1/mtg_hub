export class AccountHttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
