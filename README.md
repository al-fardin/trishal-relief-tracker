# ত্রিশাল সহায়তা জরিপ (Trishal Relief Survey & Field Tracker)

ত্রিশাল উপজেলা (১টি পৌরসভা ও ১২টি ইউনিয়ন) এর জন্য **Flutter মোবাইল অ্যাপ** + **Node.js/WebSocket ব্যাকএন্ড (Render)** + **Supabase PostgreSQL ডাটাবেস**।

## স্ট্যাক
- **মোবাইল অ্যাপ:** Flutter (`flutter_app/`) — Android & Web, HD Google Hybrid ম্যাপ (`z=21`), লাইভ GPS পাথওয়ে, স্টেপ সেন্সর, লাইভ ক্যামেরা, অফলাইন কিউ, বাংলা/EN টগল।
- **ব্যাকএন্ড:** Node.js + Express + WebSocket (`server/`) — Render ডিপ্লয়মেন্ট (`render.yaml`) + প্রতি **১০ মিনিট পরপর Keep-Alive** (`/api/ping` + `.github/workflows/keep-alive.yml`)।
- **ডাটাবেস:** Supabase PostgreSQL (`supabase/schema.sql`) + লোকাল SQLite ফলব্যাক।

## লোকাল রান
```bash
npm install
npm run build
npm start
```

## Flutter অ্যাপ চালানো / APK বিল্ড
```bash
cd flutter_app
flutter pub get
flutter run --dart-define=API_BASE_URL=https://trishal-relief-tracker.onrender.com
# Android APK:
flutter build apk --release --dart-define=API_BASE_URL=https://trishal-relief-tracker.onrender.com
```

## Render ডিপ্লয় (১০ মিনিট Keep-Alive সহ)
1. Render ড্যাশবোর্ডে এই GitHub রেপো কানেক্ট করুন (`render.yaml` অটো-ডিটেক্ট হবে)।
2. Environment Variables সেট করুন:
   - `DATABASE_URL` = Supabase Session Pooler PostgreSQL URI
   - `SUPABASE_URL` = Supabase Project URL
   - `KEEP_ALIVE_URL` = `https://<your-service>.onrender.com/api/ping`
   - `KEEP_ALIVE_INTERVAL_MIN` = `10`
3. GitHub Repository Secrets-এ `RENDER_HEALTH_URL` = `https://<your-service>.onrender.com/api/ping` যোগ করলে `.github/workflows/keep-alive.yml` প্রতি ১০ মিনিট পরপর সার্ভার জাগিয়ে রাখবে।
