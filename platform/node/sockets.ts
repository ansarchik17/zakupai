import net from "node:net";
import tls from "node:tls";
import type { SmtpSocket } from "../../lib/smtp-transport.ts";

// Stands in for `cloudflare:sockets` when the app runs on Node (see next.config.ts).
function wrap(socket: net.Socket, hostname: string, ready: string): SmtpSocket {
  const opened = new Promise<void>((resolve, reject) => {
    socket.once(ready, () => resolve());
    socket.once("error", reject);
    socket.once("close", () => reject(new Error("Connection closed")));
  });
  opened.catch(() => {});
  const closed = new Promise<void>((resolve) =>
    socket.once("close", () => resolve()),
  );
  let detach = () => {};
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      const data = (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk));
      const end = () => {
        detach();
        controller.close();
      };
      const error = (reason: Error) => {
        detach();
        controller.error(reason);
      };
      detach = () => {
        socket.off("data", data).off("end", end).off("error", error);
        socket.on("error", () => {});
      };
      socket.on("data", data).on("end", end).on("error", error);
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write: (chunk) =>
      new Promise((resolve, reject) => {
        socket.write(chunk, (error) => (error ? reject(error) : resolve()));
      }),
  });
  return {
    readable,
    writable,
    opened,
    closed,
    async close() {
      socket.destroy();
    },
    startTls() {
      detach();
      return wrap(
        tls.connect({ socket, servername: hostname }),
        hostname,
        "secureConnect",
      );
    },
  };
}

export function connect(
  { hostname, port }: { hostname: string; port: number },
  { secureTransport }: { secureTransport: "on" | "starttls" },
): SmtpSocket {
  return secureTransport === "on"
    ? wrap(
        tls.connect({ host: hostname, port, servername: hostname }),
        hostname,
        "secureConnect",
      )
    : wrap(net.connect({ host: hostname, port }), hostname, "connect");
}
