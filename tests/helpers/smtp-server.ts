// A scripted SMTP server on a random local port: enough of the protocol for
// one plain-text session, answering each step with what the test asks for.
import * as net from "node:net";

export type SmtpScript = Partial<{
  /** capabilities after EHLO */
  capabilities: string[];
  auth: string;
  mailFrom: string;
  rcptTo: (address: string) => string;
  accepted: string;
}>;

export type SmtpServer = {
  port: number;
  /** every command line received, credentials included */
  commands: string[];
  /** the raw message of each DATA */
  messages: string[];
  close: () => Promise<void>;
};

export async function startSmtpServer(script: SmtpScript = {}): Promise<SmtpServer> {
  const commands: string[] = [];
  const messages: string[] = [];
  const sockets = new Set<net.Socket>();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    const reply = (text: string) => socket.write(`${text}\r\n`);
    let buffer = "";
    let inData = false;
    reply("220 test.local ESMTP");

    const onCommand = (line: string) => {
      commands.push(line);
      const verb = line.toUpperCase();
      if (verb.startsWith("EHLO")) {
        const lines = ["test.local", ...(script.capabilities ?? ["AUTH PLAIN LOGIN"])];
        reply(lines.map((text, i) => `250${i === lines.length - 1 ? " " : "-"}${text}`).join("\r\n"));
      } else if (verb.startsWith("STARTTLS")) reply("502 5.5.1 Unrecognized command");
      else if (verb.startsWith("AUTH")) reply(script.auth ?? "235 2.7.0 Accepted");
      else if (verb.startsWith("MAIL FROM")) reply(script.mailFrom ?? "250 2.1.0 OK");
      else if (verb.startsWith("RCPT TO")) {
        const address = /<([^>]*)>/.exec(line)?.[1] ?? "";
        reply(script.rcptTo?.(address) ?? "250 2.1.5 OK");
      } else if (verb === "DATA") {
        inData = true;
        reply("354 Go ahead");
      } else if (verb === "QUIT") {
        reply("221 2.0.0 Bye");
        socket.end();
      } else reply("250 OK");
    };

    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (;;) {
        const end = buffer.indexOf(inData ? "\r\n.\r\n" : "\r\n");
        if (end === -1) return;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          inData = false;
          messages.push(text);
          reply(script.accepted ?? "250 2.0.0 Queued");
        } else onCommand(text);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    commands,
    messages,
    close: () =>
      new Promise((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
}
