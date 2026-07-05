/** Thrown by engines for any invalid move (wrong turn, malformed, rule-breaking). */
export class IllegalMoveError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IllegalMoveError'
  }
}

/** Server-side error with an HTTP status; route handlers map it to a response. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}
