# 🎯 Double J's Arcade Wedge Wars

A locally-hosted multiplayer trivia party game inspired by Trivial Pursuit. One screen on the TV, everyone plays from their phones!

## 🎮 How It Works

1. **Host** runs the server on a laptop connected to a TV
2. **Players** scan a QR code on the TV with their phones to join
3. **Play** through multiple rounds of trivia across 6 categories
4. **Win** by earning the most wedges and points!

## 🚀 Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher)
- All devices on the same WiFi network

### Setup
```bash
# Navigate to the project
cd wedge-wars

# Install dependencies
npm install

# Start the server
npm start
```

### Play
1. Open the **Host View** on the laptop browser: `http://localhost:3000/host`
2. The TV screen will show a **QR code** — have all players scan it with their phones
3. Players enter a **username** and pick an **emoji avatar**
4. Host selects **game settings** (rounds, difficulty) and presses **Start Game**!

## 🎯 Categories
| Color | Category |
|-------|----------|
| 🔵 Blue | Geography |
| 🩷 Pink | Entertainment |
| 🟡 Yellow | History |
| 🟣 Purple | Art & Literature |
| 🟢 Green | Science & Nature |
| 🟠 Orange | Sports & Leisure |

## 🎲 Round Types
- **Standard** — Multiple choice, everyone answers at once. Speed bonus for fastest!
- **Free Text** — Type your answer. AI judges your response.
- **Blitz** — 10 rapid-fire questions in 60 seconds!
- **Close Call** — All 5 answers are correct, pick the BEST one.
- **Grab Bag** — 16 answers, only 8 correct. Wrong pick = eliminated!
- **Switchagories** — Choose your category. Double points on your own pick!
- **Steal** — Got it wrong? Others can buzz in to steal your points!

## ⚙️ Configuration

### API Key
The game uses Google's Gemini AI for question generation and answer judging. 
Your API key is stored in the `.env` file:

```
GEMINI_API_KEY=your_key_here
```

Get a key at [Google AI Studio](https://aistudio.google.com/apikey).

### Game Settings (in lobby)
- **Rounds:** 3 (quick), 5 (standard), or 7 (marathon)
- **Difficulty:** Standard (adult) or Family (easier)

## ⌨️ Host Keyboard Shortcuts
| Key | Action |
|-----|--------|
| `Space` | Start game / Advance to next |
| `N` | Force-skip current question |
| `P` | Pause / Resume |
| `O` | Toggle answer override mode |
| `Esc` | Return to lobby |

## 🏗️ Tech Stack
- **Backend:** Node.js + Express + Socket.io
- **Frontend:** Vanilla HTML/CSS/JS
- **AI:** Google Gemini 2.5 Flash
- **Audio:** Web Audio API (procedural sounds)

## 📁 Project Structure
```
wedge-wars/
├── .env                    # API key (keep private!)
├── package.json
├── server/
│   ├── index.js            # Express + Socket.io server
│   ├── gameManager.js      # Game state machine
│   ├── geminiClient.js     # Gemini API wrapper
│   ├── questionGenerator.js # Question generation
│   ├── scoring.js          # Points & wedge system
│   └── roundTypes/         # Round type handlers
├── public/
│   ├── host/               # TV display (host view)
│   ├── player/             # Phone controller
│   └── shared/             # Shared CSS & constants
└── README.md
```

## 🎉 Have fun!
