export class RequestError extends Error {
  chatId: string | undefined;

  constructor(message: string, chatId?: string) {
    super(message);
    this.chatId = chatId;
  }
}
