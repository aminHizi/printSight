# PrintSight

A live dashboard that watches 3D printers and helps catch failed prints early.

![PrintSight dashboard, shown with demo printers](https://aminhizi.github.io/images/printsight.jpg)

A camera films the print, and AI models on a Raspberry Pi look for problems such as spaghetti and stringing. When they find one, the alert shows up here next to the camera view and the printer data, and the print can be paused.

Made with Mohamed Hamzaoui during a three-month internship at Fab43. This repository is the dashboard and its backend. The detection code that runs on the Raspberry Pi is not included.

## How it works

- **Raspberry Pi:** runs the detection and publishes telemetry, detections and events over MQTT.
- **Dashboard** (`frontend/`): React. Subscribes to MQTT over WebSockets, so new data appears as it is sent.
- **Backend** (`backend/`): Node.js and Express. Handles sign-in, listens to the same MQTT topics, saves printers and logs in MongoDB, and passes commands to the printer.

## Run it

You need Node.js. You don't need to install MongoDB: the first start downloads a local copy.

1. In `backend/`, create a `.env` file with `JWT_SECRET=` and a long random value.
2. Start the backend:
   ```
   cd backend
   npm install
   npm run dev
   ```
3. In a second terminal, create a demo account:
   ```
   cd backend
   node scripts/seed-demo.js
   ```
4. In a third terminal, start the dashboard and open http://localhost:3000:
   ```
   cd frontend
   npm install
   npm run dev
   ```

Without a Raspberry Pi running the detection, the dashboard opens but has no live data.
