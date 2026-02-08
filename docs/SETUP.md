# ProveIT Development Setup Guide

This guide covers setting up the ProveIT backend with the **Supabase hybrid architecture**.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                    HYBRID ARCHITECTURE                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────────────┐      ┌──────────────────────┐         │
│  │      SUPABASE        │      │   CUSTOM BACKEND     │         │
│  │                      │      │   (Express + Prisma) │         │
│  │  • Authentication    │      │                      │         │
│  │  • User profiles     │      │  • C2PA signing      │         │
│  │  • Storage (images)  │      │  • Blockchain tx     │         │
│  │  • Real-time sync    │      │  • Verification      │         │
│  │  • PostgreSQL (RLS)  │      │  • Image processing  │         │
│  └──────────────────────┘      └──────────────────────┘         │
│           │                              │                      │
│           └──────────────────────────────┘                      │
│                          │                                      │
│                          ▼                                      │
│               ┌──────────────────────┐                          │
│               │   Mobile Apps        │                          │
│               │   (iOS / Android)    │                          │
│               └──────────────────────┘                          │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Prerequisites

- **Node.js 20+**
- **npm** or **pnpm**
- **Supabase account** (free tier works)
- **Git**

### For Mobile Development
- **iOS**: macOS + Xcode 15+
- **Android**: Android Studio Hedgehog+

---

## Step 1: Create Supabase Project

1. Go to [supabase.com](https://supabase.com) and sign up/login
2. Click **"New Project"**
3. Fill in:
   - **Name**: `proveit` (or your preferred name)
   - **Database Password**: Generate a strong password (save it!)
   - **Region**: Choose closest to your users
4. Click **"Create new project"** and wait for setup (~2 minutes)

---

## Step 2: Get Supabase Credentials

Once your project is ready:

1. Go to **Project Settings** (gear icon) → **API**
2. Copy these values:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** key → `SUPABASE_ANON_KEY`
   - **service_role** key → `SUPABASE_SERVICE_ROLE_KEY`

3. Go to **Project Settings** → **Database**
4. Copy the **Connection string** (URI format):
   - Use **Transaction pooler** connection for `DATABASE_URL`
   - Use **Session pooler** or **Direct** for migrations

---

## Step 3: Set Up Database Schema

1. Go to **SQL Editor** in your Supabase dashboard
2. Copy the contents of `backend/supabase/migrations/001_initial_setup.sql`
3. Paste and click **"Run"**

This creates:
- `profiles` table (extends auth.users)
- `devices` table
- `captures` table
- `verification_logs` table
- Row Level Security (RLS) policies
- Auto-create profile trigger on signup

---

## Step 4: Set Up Storage Bucket

1. Go to **Storage** in Supabase dashboard
2. Click **"New bucket"**
3. Create bucket:
   - **Name**: `captures`
   - **Public bucket**: Yes (for public image URLs)
4. Click **"Create bucket"**

### Storage Policies

#### Option A: Using the Storage UI

Click on the `captures` bucket → **Policies** → **New Policy**:

**Policy 1: Allow authenticated uploads**
- Policy name: `Allow authenticated uploads`
- Allowed operation: **INSERT**
- Target roles: `authenticated`
- Policy definition (expression only):
```sql
bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]
```

**Policy 2: Allow public reads**
- Policy name: `Allow public reads`
- Allowed operation: **SELECT**
- Target roles: Leave default (public)
- Policy definition:
```sql
bucket_id = 'captures'
```

**Policy 3: Allow users to delete own files**
- Policy name: `Allow users to delete own files`
- Allowed operation: **DELETE**
- Target roles: `authenticated`
- Policy definition:
```sql
bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]
```

#### Option B: Using SQL Editor

Go to **SQL Editor** and run this complete SQL:

```sql
-- Allow authenticated users to upload to their own folder
CREATE POLICY "Allow authenticated uploads"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]);

-- Allow anyone to view files
CREATE POLICY "Allow public reads"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'captures');

-- Allow users to delete their own files
CREATE POLICY "Allow users to delete own files"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]);
```

---

## Step 5: Configure Backend

### Clone and Install

```bash
cd ProveIT/backend
npm install
```

### Create Environment File

```bash
cp env.example .env
```

Edit `.env` with your Supabase credentials:

```env
# Server
PORT=3000
NODE_ENV=development

# Supabase (from Step 2)
SUPABASE_URL=https://your-project-id.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_STORAGE_BUCKET=captures

# Database (from Step 2 - use Transaction pooler)
DATABASE_URL="postgresql://postgres.xxxx:password@aws-0-region.pooler.supabase.com:6543/postgres?pgbouncer=true"
```

### Generate Prisma Client

```bash
npm run db:generate
```

### Push Schema to Database (Alternative to SQL migration)

If you didn't run the SQL migration in Step 3:

```bash
npm run db:push
```

---

## Step 6: Run the Backend

```bash
npm run dev
```

You should see:
```
🚀 ProveIT API server running on port 3000
📍 Environment: development
```

### Test the API

```bash
curl http://localhost:3000/health
# {"status":"ok","timestamp":"2024-01-15T10:30:00.000Z"}
```

---

## Step 7: Configure Mobile Apps

### iOS App

Edit `ios/ProveIT/App/AppConfiguration.swift`:

```swift
struct AppConfiguration {
    static let supabaseURL = "https://your-project-id.supabase.co"
    static let supabaseAnonKey = "your-anon-key"
    static let apiBaseURL = "http://localhost:3000/api/v1"
}
```

### Android App

Edit `android/app/build.gradle.kts`:

```kotlin
buildConfigField("String", "SUPABASE_URL", "\"https://your-project-id.supabase.co\"")
buildConfigField("String", "SUPABASE_ANON_KEY", "\"your-anon-key\"")
buildConfigField("String", "API_BASE_URL", "\"http://10.0.2.2:3000/api/v1\"")
```

---

## Authentication Flow

```
┌─────────────┐                    ┌─────────────┐                    ┌─────────────┐
│  Mobile App │                    │  Supabase   │                    │   Backend   │
└──────┬──────┘                    └──────┬──────┘                    └──────┬──────┘
       │                                  │                                  │
       │  1. Sign up/Login                │                                  │
       │─────────────────────────────────>│                                  │
       │                                  │                                  │
       │  2. Return access_token          │                                  │
       │<─────────────────────────────────│                                  │
       │                                  │                                  │
       │  3. Sync profile (POST /auth/sync-profile)                          │
       │─────────────────────────────────────────────────────────────────────>│
       │                                  │                                  │
       │  4. Register device (POST /auth/device)                             │
       │─────────────────────────────────────────────────────────────────────>│
       │                                  │                                  │
       │  5. Upload capture (POST /captures)                                 │
       │─────────────────────────────────────────────────────────────────────>│
       │  Authorization: Bearer <token>   │                                  │
```

---

## API Endpoints

### Authentication

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/v1/auth/sync-profile` | POST | Sync profile after Supabase signup |
| `/api/v1/auth/device` | POST | Register device for verification |
| `/api/v1/auth/devices` | GET | List registered devices |
| `/api/v1/auth/devices/:id` | DELETE | Remove a device |

### Users

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/v1/users/me` | GET | Get current user profile |
| `/api/v1/users/me` | PATCH | Update profile |
| `/api/v1/users/me` | DELETE | Delete account |

### Captures

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/v1/captures` | POST | Upload signed capture |
| `/api/v1/captures` | GET | List captures (paginated) |
| `/api/v1/captures/:id` | GET | Get single capture |
| `/api/v1/captures/:id` | DELETE | Delete capture |
| `/api/v1/captures/:id/verify-blockchain` | GET | Verify on blockchain |

---

## Testing the Full Flow

### 1. Sync profile with backend

```bash
curl -X POST http://localhost:3000/api/v1/auth/sync-profile \
  -H "Authorization: Bearer YOUR_SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"displayName": "Test User"}'
```

### 2. Register a device

```bash
curl -X POST http://localhost:3000/api/v1/auth/device \
  -H "Authorization: Bearer YOUR_SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "deviceId": "test-device-123",
    "platform": "ios",
    "deviceName": "iPhone 15 Pro",
    "appVersion": "1.0.0"
  }'
```

### 3. Get user profile

```bash
curl http://localhost:3000/api/v1/users/me \
  -H "Authorization: Bearer YOUR_SUPABASE_ACCESS_TOKEN"
```

---

## Prisma Studio (Database GUI)

```bash
npm run db:studio
```

Opens at `http://localhost:5555`

---

## Troubleshooting

### "Invalid JWT" errors
- Ensure you're using the correct Supabase access token
- Check token hasn't expired (default 1 hour)
- Verify `SUPABASE_URL` and keys are correct

### Database connection errors
- Check `DATABASE_URL` is correct
- Ensure you're using the pooler connection string
- Verify your IP is allowed in Supabase Dashboard

### Storage upload errors
- Verify bucket `captures` exists
- Check storage policies are set up correctly

### Prisma errors
```bash
npm run db:generate
npx prisma migrate reset  # WARNING: deletes data
```

---

## Production Deployment

### Required Environment Variables

```env
NODE_ENV=production
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
DATABASE_URL=your-production-database-url
```

### Build and Run

```bash
npm run build
npm start
```

---

## Next Steps

1. Set up [C2PA certificates](./C2PA.md) for production
2. Deploy [blockchain contract](./BLOCKCHAIN.md) to Base
3. Configure CI/CD for automated deployments
