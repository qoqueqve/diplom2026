import { io, Socket } from "socket.io-client";
import { getBackendOrigin } from "./utils/apiBase";

let socket: Socket | null = null;

export function connectSocket(token: string) {
  if (socket) {
    return socket;
  }

  socket = io(getBackendOrigin(), {
    path: "/socket.io",
    auth: {
      token,
    },
    transports: ["polling", "websocket"],
    reconnection: true,
    reconnectionAttempts: 8,
    timeout: 20000,
  });

  socket.on("connect_error", (err) => {
    console.error("Socket connect error:", err.message);
  });

  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}


