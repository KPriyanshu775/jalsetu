# Sensor intake (ESP32 nodes)

Set `DEVICE_API_KEY` on the server, then create each pipe segment once (administrator sign-in required):

    POST /api/sensors/segments   {"id":"SEG-001","name":"Test loop","age_years":12,"material":"PVC","reports":0}

Each ESP32 node sends readings from the inlet and outlet of the segment:

    curl -X POST http://localhost:8000/api/sensors/readings \
      -H "Content-Type: application/json" -H "X-Device-Key: $DEVICE_API_KEY" \
      -d '{"readings":[{"device_id":"ESP-01","segment_id":"SEG-001","position":"inlet","seq":1,
            "ts":"2026-11-28T10:00:00Z","flow_lpm":10.0,"pressure_bar":3.0}]}'

- Readings are rejected for an unknown segment, flow outside 0 to 5000 L/min, pressure outside -1 to 25 bar or a future timestamp.
- `(device_id, seq)` is unique: a repeated reading is counted as a duplicate and not stored twice.
- Gaps in the sequence numbers are reported as missing readings.
- With the segment running at a known no-leak condition, `POST /api/sensors/segments/SEG-001/baseline` (administrator) stores its baseline imbalance and pressure.
- `GET /api/sensors/segments` returns, per segment, the latest inlet and outlet readings, ΔQ, the corrected ΔQc, ΔP and the risk level. The Pipe segments page shows these rows tagged **Sensor**; generated rows are tagged **Simulated**.
