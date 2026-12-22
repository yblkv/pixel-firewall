// The check of a response failed, so its page content must not be shown. The message is written for the
// agent, so it never contains text from the page. The details go to the log only.
export class CheckFailure extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CheckFailure';
  }
}
