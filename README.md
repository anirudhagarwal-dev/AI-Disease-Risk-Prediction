# 🏥 AI-Powered Disease Risk Prediction System

**Theme:** Healthcare & Artificial Intelligence 🤖  
**Tagline:** "Predict Early. Prevent Better." 🛡️

An AI-based predictive healthcare solution that identifies and forecasts the risk of chronic diseases (diabetes, heart failure, and cancer) using patient data. The system uses machine learning models to analyze health indicators and predict disease risks early — enabling preventive care instead of reactive treatment.

---

## 🌟 Features

### 🩺 Core Capabilities
- ✅ **Disease Risk Prediction** - AI-powered risk assessment for Diabetes, Heart Failure, and Cancer.
- ✅ **Patient Dashboard** - Personalized health insights and risk tracking over time.
- ✅ **Clinician Alerts** - Real-time alerts for high-risk patients requiring immediate attention.
- ✅ **Preventive Action Plans** - Personalized recommendations and preventive care timelines.

### 🚀 Advanced Functionality
- 🌐 **Multilingual Support** - Accessible in 8+ Indian languages (Hindi, Tamil, Telugu, etc.).
- 🤖 **AI Chatbots** - Specialized bots for General Health, Mental Health, and Image/Voice Analysis (powered by Google Gemini).
- 📊 **Risk Trend Visualization** - Interactive charts to track risk changes over time.
- 💉 **Vaccination Reminders** - Track and get notified about upcoming vaccinations.
- 📱 **SMS & WhatsApp Integration** - Get health alerts directly on your phone.

---

## 🛠️ Tech Stack

### Frontend
- **Framework**: React 18 ⚛️
- **Language**: TypeScript 📘
- **Build Tool**: Vite ⚡
- **Styling**: Tailwind CSS 🎨
- **Routing**: React Router DOM 🛣️
- **Icons**: Lucide React 🖼️
- **Animations**: Framer Motion 🎬

### Backend
- **Runtime**: Node.js 🟢
- **Framework**: Express.js 🚂
- **Database**: SQLite / MongoDB 🗄️
- **AI Integration**: Google Gemini AI 🧠

### Tools & APIs
- **Maps**: Google Maps API 🗺️
- **Auth**: Google OAuth 🔐
- **Communication**: Twilio (SMS/WhatsApp) 💬

---

## ⚙️ Setup & Installation

Follow these steps to get the project running on your local machine.

### 1️⃣ Backend Setup

Navigate to the server directory and install dependencies:

```bash
cd server
npm install
```

Create a `server/.env` file with the following configuration:

```env
PORT=4000
DATABASE_URL=./data.db
GOOGLE_API_KEY=YOUR_GOOGLE_API_KEY
GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_MAPS_API_KEY

# Twilio (Optional - for SMS & WhatsApp)
TWILIO_ACCOUNT_SID=YOUR_TWILIO_ACCOUNT_SID
TWILIO_AUTH_TOKEN=YOUR_TWILIO_AUTH_TOKEN
TWILIO_PHONE_NUMBER=YOUR_TWILIO_PHONE_NUMBER
```

Start the backend server:

```bash
node server-simple.cjs
```

### 2️⃣ Frontend Setup

Open a new terminal, navigate to the project root, and install dependencies:

```bash
npm install
```

Create a `.env` file in the project root:

```env
VITE_API_BASE_URL=http://localhost:4000
VITE_GOOGLE_API_KEY=YOUR_GOOGLE_API_KEY
VITE_GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_MAPS_API_KEY
VITE_GOOGLE_CLIENT_ID=YOUR_GOOGLE_CLIENT_ID
```

Start the development server:

```bash
npm run dev
```

The application will be available at `http://localhost:5173` (or `http://localhost:3000` if configured).

---


## 🌍 Impact

- **For Doctors** 👨‍⚕️: Smart diagnostic support and prioritization of high-risk patients.
- **For Patients** 🧑‍: Early warnings and personalized prevention plans.
- **For Healthcare Systems** 🏥: Cost savings and reduced late-stage interventions.

---

## 📄 License

This project is licensed for the **Hackathon AI Health** initiative.

---

<p align="center">Made with ❤️ by HealthPredict AI Team</p>