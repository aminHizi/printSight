import { useEffect, useRef, useState } from 'react';
import mqtt from 'mqtt';

/**
 * Live data from the PrintGuard edge node, received over MQTT.
 *
 * Browsers cannot open a raw MQTT socket (port 1883), so the broker must also
 * listen on WebSockets — the bundled development broker serves port 9001.
 * Printer parameters, the printer link state and every detection solution's
 * results arrive here the moment the edge node publishes them.
 */
export function resolveMqttUrl(configured) {
  if (configured) return configured;
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.hostname}:9001`;
}

export default function useEdgeMqtt({ url, baseTopic = 'printguard', serial }) {
  const [brokerConnected, setBrokerConnected] = useState(false);
  const [brokerError, setBrokerError] = useState('');
  const [printer, setPrinter] = useState(null);
  const [status, setStatus] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [detections, setDetections] = useState({});
  const [events, setEvents] = useState([]);
  const serialRef = useRef(serial);

  useEffect(() => {
    serialRef.current = serial;
  }, [serial]);

  useEffect(() => {
    if (!url) return undefined;

    const client = mqtt.connect(url, {
      clientId: `printsight-web-${Math.random().toString(16).slice(2, 10)}`,
      reconnectPeriod: 3000,
      connectTimeout: 8000,
      clean: true,
    });
    const topics = ['status', 'printer', 'telemetry', 'detection/+', 'event'].map((t) => `${baseTopic}/${t}`);

    client.on('connect', () => {
      setBrokerConnected(true);
      setBrokerError('');
      client.subscribe(topics);
    });
    client.on('reconnect', () => setBrokerConnected(false));
    client.on('close', () => setBrokerConnected(false));
    client.on('error', (err) => setBrokerError(err?.message || 'MQTT connection error'));

    client.on('message', (topic, payload) => {
      let data;
      try {
        data = JSON.parse(payload.toString());
      } catch {
        return;
      }
      const leaf = topic.slice(baseTopic.length + 1);
      // Printer payloads carry their serial: ignore data about a different printer.
      const mine = !serialRef.current || !data.serial || data.serial === serialRef.current;

      if (leaf === 'status') setStatus(data);
      else if (leaf === 'printer') setPrinter(data);
      else if (leaf === 'telemetry') {
        if (mine) setTelemetry(data);
      } else if (leaf.startsWith('detection/')) {
        if (mine) setDetections((prev) => ({ ...prev, [leaf.split('/')[1]]: data }));
      } else if (leaf === 'event') {
        if (mine) setEvents((prev) => [data, ...prev].slice(0, 25));
      }
    });

    return () => {
      client.end(true);
    };
  }, [url, baseTopic]);

  return { brokerConnected, brokerError, printer, status, telemetry, detections, events };
}
