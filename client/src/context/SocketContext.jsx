/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';

const SocketContext = createContext({
  socket: null,
  connected: false,
  lastEvent: null,
});

const SOCKET_EVENTS = [
  'patients:update',
  'lits:update',
  'stats:update',
  'alerts:update',
];

const LOCALHOST_URL_REGEX =
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i;

function getSameOrigin() {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

function resolveSocketUrl() {
  let resolved;

  const explicit = (import.meta.env.VITE_SOCKET_URL || '').trim();
  if (explicit) {
    resolved = explicit.replace(/\/+$/, '');
  } else {
    const apiUrl = (import.meta.env.VITE_API_URL || '').trim();
    if (apiUrl) {
      if (/^https?:\/\//i.test(apiUrl)) {
        try {
          resolved = new URL(apiUrl).origin;
        } catch {
          resolved = apiUrl.replace(/\/+$/, '').replace(/\/api$/i, '');
        }
      } else {
        // Chemin relatif (ex. "/api") -> même origine que la page
        resolved = getSameOrigin();
      }
    } else {
      resolved = import.meta.env.PROD
        ? getSameOrigin()
        : 'http://localhost:5000';
    }
  }

  if (import.meta.env.PROD && LOCALHOST_URL_REGEX.test(resolved)) {
    console.warn(
      `URL Socket.IO locale détectée (${resolved}) dans un build de production. Retirez VITE_SOCKET_URL / VITE_API_URL pointant vers localhost avant npm run build.`
    );
  }

  return resolved;
}

function readToken() {
  try {
    return localStorage.getItem('token') || null;
  } catch {
    return null;
  }
}

export function SocketProvider({ children }) {
  const [socket] = useState(() =>
    io(resolveSocketUrl(), {
      autoConnect: false,
      withCredentials: true,
      reconnectionDelayMax: 10000,
      auth: (cb) => {
        cb({ token: readToken() });
      },
    })
  );

  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState(null);

  useEffect(() => {
    const handleConnect = () => setConnected(true);
    const handleDisconnect = () => setConnected(false);
    const handleConnectError = () => setConnected(false);

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);

    const eventHandlers = SOCKET_EVENTS.map((eventName) => {
      const handler = (payload) => {
        setLastEvent({ event: eventName, payload, at: Date.now() });
        if (eventName !== 'stats:update') {
          window.dispatchEvent(new Event('dossicom:db-updated'));
        }
      };
      socket.on(eventName, handler);
      return [eventName, handler];
    });

    const reconnectWithCurrentToken = () => {
      socket.disconnect().connect();
    };

    const handleStorage = (e) => {
      if (e.key === 'token' || e.key === null) {
        reconnectWithCurrentToken();
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('dossicom:auth-changed', reconnectWithCurrentToken);

    socket.connect();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      eventHandlers.forEach(([eventName, handler]) => {
        socket.off(eventName, handler);
      });
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(
        'dossicom:auth-changed',
        reconnectWithCurrentToken
      );
      socket.disconnect();
    };
  }, [socket]);

  const value = useMemo(
    () => ({ socket, connected, lastEvent }),
    [socket, connected, lastEvent]
  );

  return (
    <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
  );
}

export function useSocket() {
  return useContext(SocketContext);
}

export default SocketContext;