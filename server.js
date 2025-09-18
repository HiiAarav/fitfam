const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();
const fetch = require('node-fetch'); // node-fetch@2 for CommonJS

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
// Middleware
const allowedOrigins = ['https://famfit1.netlify.app']; // ADDED YOUR CORRECT NETLIFY URL HERE
app.use(cors({
  origin: function(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.indexOf(origin) === -1) {
      const msg = 'The CORS policy for this site does not allow access from the specified Origin.';
      return callback(new Error(msg), false);
    }
    return callback(null, true);
  }
}));
app.use(express.json());
app.use(express.static('public'));

// xAI Grok API Helper
async function callXAIAPI(systemPrompt = "", userPrompt, isJson = false) {
  const endpoint = 'https://api.x.ai/v1/chat/completions';
  const apiKey = process.env.XAI_API_KEY;

  if (!apiKey) {
    throw new Error('XAI_API_KEY not set in .env');
  }
  if (typeof fetch !== 'function') {
    throw new Error('fetch is not a function - ensure node-fetch@2 is installed');
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'grok-beta',
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: userPrompt }
        ],
        temperature: isJson ? 0.1 : 0.7,
        max_tokens: isJson ? 1000 : 500,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error('xAI API Error:', errorData);
      if (response.status === 429) {
        throw new Error('Rate limit exceeded. Check https://console.x.ai/usage.');
      }
      throw new Error(`xAI API failed: ${response.status} - ${errorData.message || 'Unknown error'}`);
    }

    const data = await response.json();
    if (!data.choices || data.choices.length === 0) {
      throw new Error('No response from xAI API');
    }

    const content = data.choices[0].message.content;
    console.log('xAI Usage:', data.usage);
    return content;
  } catch (error) {
    console.error('xAI API Call Error:', error.message);
    throw error;
  }
}

// Helper to extract JSON from markdown
function extractJsonFromMarkdown(text) {
  const jsonBlockRegex = /```json\n([\s\S]*?)\n```/;
  const match = text.match(jsonBlockRegex);
  if (match && match[1]) {
    try {
      return JSON.parse(match[1]);
    } catch (e) {
      try {
        return JSON.parse(text);
      } catch (e2) {
        throw new Error(`Could not parse JSON: ${e2.message}`);
      }
    }
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`Could not parse JSON: ${e.message}`);
  }
}

// MongoDB Connection
mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true })
  .then(() => console.log('MongoDB connected successfully.'))
  .catch(err => console.error('MongoDB connection error:', err));

// Mongoose Schemas
const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, lowercase: true },
  password: { type: String, required: true }, // Added for authentication
  createdAt: { type: Date, default: Date.now },
  lastLogin: { type: Date, default: Date.now },
  loginStreak: { type: Number, default: 1 },
  longestStreak: { type: Number, default: 1 },
  weightHistory: [{ weight: Number, date: Date }],
  bodyMeasurements: [{ waist: Number, chest: Number, arms: Number, date: Date }],
  personalBests: [{ exercise: String, weight: Number }],
  badges: [String]
});

const WorkoutSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  username: String,
  date: { type: Date, default: Date.now },
  exercise: String,
  sets: Number,
  reps: Number,
  shared: { type: Boolean, default: false }
});

const MealSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  date: { type: Date, default: Date.now },
  description: String,
  name: String,
  calories: Number,
  protein: Number,
  carbs: Number,
  fats: Number,
});

const YogaRoutineSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  date: { type: Date, default: Date.now },
  focus: String,
  duration: Number,
  routine: [{ pose: String, description: String, duration_seconds: Number }],
});

const User = mongoose.model('User', UserSchema);
const Workout = mongoose.model('Workout', WorkoutSchema);
const Meal = mongoose.model('Meal', MealSchema);
const YogaRoutine = mongoose.model('YogaRoutine', YogaRoutineSchema);

// API Endpoints
// User Authentication (Updated with Password)
app.post('/api/users/register', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ message: 'Username and password are required.' });
    
    const existingUser = await User.findOne({ username: username.toLowerCase() });
    if (existingUser) return res.status(400).json({ message: 'Username already taken.' });

    const newUser = new User({ username: username.toLowerCase(), password }); // Password stored as plain text for simplicity
    await newUser.save();
    res.status(201).json({ username: newUser.username });
  } catch (error) {
    res.status(500).json({ message: 'Server error during registration.', error: error.message });
  }
});

app.post('/api/users/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const user = await User.findOne({ username: username.toLowerCase(), password });
    if (!user) return res.status(401).json({ message: 'Invalid credentials.' });

    const today = new Date();
    const lastLogin = new Date(user.lastLogin);
    today.setHours(0,0,0,0);
    lastLogin.setHours(0,0,0,0);

    const diffTime = today - lastLogin;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 1) {
      user.loginStreak += 1;
    } else if (diffDays > 1) {
      user.loginStreak = 1;
    }
    
    if (user.loginStreak > user.longestStreak) {
      user.longestStreak = user.loginStreak;
    }
    
    user.lastLogin = new Date();
    await user.save();

    res.status(200).json({ username: user.username });
  } catch (error) {
    res.status(500).json({ message: 'Server error during login.', error: error.message });
  }
});

// User Data
app.get('/api/users/:username', async (req, res) => {
  try {
    const { username } = req.params;
    const user = await User.findOne({ username: username.toLowerCase() });
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const workouts = await Workout.find({ userId: user._id }).sort({ date: -1 });
    const meals = await Meal.find({ userId: user._id }).sort({ date: -1 });
    const yogaRoutines = await YogaRoutine.find({ userId: user._id }).sort({ date: -1 });

    res.json({ user, workouts, meals, yogaRoutines });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch user data.', error: error.message });
  }
});

// Update User Data
app.post('/api/data/:username', async (req, res) => {
  try {
    const { username } = req.params;
    const { type, data } = req.body;
    const user = await User.findOne({ username: username.toLowerCase() });
    if (!user) return res.status(404).json({ message: 'User not found.' });
    
    data.date = new Date();

    if (type === 'weight') {
      user.weightHistory.push(data);
    } else if (type === 'measurements') {
      user.bodyMeasurements.push(data);
    } else if (type === 'pb') {
      const existingPbIndex = user.personalBests.findIndex(pb => pb.exercise === data.exercise);
      if (existingPbIndex > -1) {
        if (data.weight > user.personalBests[existingPbIndex].weight) {
          user.personalBests[existingPbIndex].weight = data.weight;
        }
      } else {
        user.personalBests.push(data);
      }
    } else {
      return res.status(400).json({ message: 'Invalid data type.' });
    }
    
    await user.save();
    res.status(200).json(user);
  } catch (error) {
    res.status(500).json({ message: 'Failed to update user data.', error: error.message });
  }
});

// Activity Logging
app.post('/api/activities/:username', async (req, res) => {
  try {
    const { username } = req.params;
    const { type, data } = req.body;
    const user = await User.findOne({ username: username.toLowerCase() });
    if (!user) return res.status(404).json({ message: 'User not found.' });

    let newActivity;
    data.userId = user._id;
    data.username = user.username;
    data.date = new Date();

    if (type === 'workout') {
      if (Array.isArray(data.exercises)) {
        const workouts = data.exercises.map(ex => ({ ...ex, userId: user._id, username: user.username, date: new Date() }));
        newActivity = await Workout.insertMany(workouts);
      } else {
        newActivity = new Workout(data);
        await newActivity.save();
      }
    } else if (type === 'meal') {
      newActivity = new Meal(data);
      await newActivity.save();
    } else if (type === 'yoga') {
      newActivity = new YogaRoutine(data);
      await newActivity.save();
    } else {
      return res.status(400).json({ message: 'Invalid activity type.' });
    }
    res.status(201).json(newActivity);
  } catch (error) {
    res.status(500).json({ message: 'Failed to log activity.', error: error.message });
  }
});

// Workout Sharing
app.put('/api/workouts/:id/share', async (req, res) => {
  try {
    const workout = await Workout.findByIdAndUpdate(req.params.id, { shared: true }, { new: true });
    if (!workout) return res.status(404).json({ message: 'Workout not found.' });
    res.json(workout);
  } catch (error) {
    res.status(500).json({ message: 'Failed to share workout.', error: error.message });
  }
});

// Community Features
app.get('/api/community/feed', async (req, res) => {
  try {
    const feed = await Workout.find({ shared: true }).sort({ date: -1 }).limit(20);
    res.json(feed);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch community feed.', error: error.message });
  }
});

app.get('/api/community/leaderboard', async (req, res) => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const leaderboard = await Workout.aggregate([
      { $match: { date: { $gte: thirtyDaysAgo } } },
      { $group: { _id: "$username", workoutCount: { $sum: 1 } } },
      { $sort: { workoutCount: -1 } },
      { $limit: 10 },
      { $project: { username: "$_id", workoutCount: 1, _id: 0 } }
    ]);
    res.json(leaderboard);
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch leaderboard.', error: error.message });
  }
});

// AI-Powered Endpoints
app.post('/api/ai/tip', async (req, res) => {
  try {
    const { activityCount } = req.body;
    const prompt = `As an AI fitness coach for FitFam, provide a short, motivational fitness tip (20-30 words) for a user who has logged ${activityCount} activities recently. Make it inspiring and actionable.`;
    const responseText = await callXAIAPI('', prompt);
    res.json({ result: responseText });
  } catch (error) {
    console.error("xAI API Error (Tip):", error.message);
    res.status(500).json({ message: "An error occurred with the AI service." });
  }
});

app.post('/api/ai/report', async (req, res) => {
  try {
    const { workouts, meals } = req.body;
    const prompt = `Analyze the following user data from the last 7 days for FitFam.\nWorkouts: ${JSON.stringify(workouts)}\nMeals: ${JSON.stringify(meals)}\nGenerate a weekly performance summary with markdown headings: 'Highlights', 'Areas for Improvement', 'Actionable Tip for Next Week'. Keep it concise and encouraging.`;
    const responseText = await callXAIAPI('', prompt);
    res.json({ result: responseText });
  } catch (error) {
    console.error("xAI API Error (Report):", error.message);
    res.status(500).json({ message: "An error occurred with the AI service." });
  }
});

app.post('/api/ai/workout', async (req, res) => {
  const { goal, level } = req.body;
  try {
    const systemPrompt = `You are a world-class fitness trainer. Respond ONLY with a valid JSON array of 5-7 exercise objects: [{"exercise":"Exercise Name","sets":"Number of sets","reps":"Rep range"}]. Tailor to the user's goal and level for a full-body plan.`;
    const prompt = `Goal: ${goal}. Level: ${level}. Create a unique plan.`;
    const responseText = await callXAIAPI(systemPrompt, prompt, true);
    const jsonResponse = extractJsonFromMarkdown(responseText);
    res.json({ result: jsonResponse });
  } catch (error) {
    console.error("xAI API Error (Workout):", error.message);
    res.status(500).json({ message: "AI failed to generate a valid workout." });
  }
});

app.post('/api/ai/yoga', async (req, res) => {
  const { focus, duration } = req.body;
  try {
    const systemPrompt = `You are a professional yoga instructor. Respond ONLY with a valid JSON array of pose objects: [{"pose":"Pose Name","description":"A brief, clear description of the pose.","duration_seconds":120}]. Total duration_seconds should equal ${duration * 60}. Create a routine for the focus.`;
    const prompt = `Focus: ${focus}. Duration: ${duration} minutes.`;
    const responseText = await callXAIAPI(systemPrompt, prompt, true);
    const jsonResponse = extractJsonFromMarkdown(responseText);
    res.json({ result: jsonResponse });
  } catch (error) {
    console.error("xAI API Error (Yoga):", error.message);
    res.status(500).json({ message: "AI failed to generate a valid routine." });
  }
});

app.post('/api/ai/meal', async (req, res) => {
  const { description } = req.body;
  try {
    const systemPrompt = `You are a nutritionist. Analyze the meal and respond ONLY with a JSON object: {"name":"Meal Name","calories":450,"protein":30,"carbs":50,"fats":20}.`;
    const prompt = `Meal description: ${description}.`;
    const responseText = await callXAIAPI(systemPrompt, prompt, true);
    const jsonResponse = extractJsonFromMarkdown(responseText);
    res.json({ result: jsonResponse });
  } catch (error) {
    console.error("xAI API Error (Meal):", error.message);
    res.status(500).json({ message: "AI failed to analyze the meal." });
  }
});

app.post('/api/ai/dietplan', async (req, res) => {
  try {
    const { goal } = req.body;
    const prompt = `Suggest a one-day meal plan for a user with dietary goal: "${goal}". Provide Breakfast, Lunch, and Dinner. Format as plain text with headings (e.g., "**Breakfast:** ...").`;
    const responseText = await callXAIAPI('', prompt);
    res.json({ result: responseText });
  } catch (error) {
    console.error("xAI API Error (Diet Plan):", error.message);
    res.status(500).json({ message: "An error occurred with the AI service." });
  }
});

// Smart Goal Setting (New Feature)
app.post('/api/ai/goals', async (req, res) => {
  try {
    const { workouts, meals } = req.body;
    const prompt = `Based on this user data from the last 30 days for FitFam:\nWorkouts: ${JSON.stringify(workouts)}\nMeals: ${JSON.stringify(meals)}\nSuggest a realistic fitness goal for the next week (e.g., increase workouts, improve meal quality). Respond as a JSON object: {"goal":"Description","type":"workout/meal"}.`;
    const responseText = await callXAIAPI('', prompt, true);
    const jsonResponse = extractJsonFromMarkdown(responseText);
    res.json({ result: jsonResponse });
  } catch (error) {
    console.error("xAI API Error (Goals):", error.message);
    res.status(500).json({ message: "AI failed to suggest a goal." });
  }
});

// Server Start
app.listen(PORT, () => console.log(`Server running on port ${PORT}. xAI API integrated - get key from https://x.ai/api`));