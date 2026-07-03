# Daily Work Tracker — API

Node.js + MongoDB REST API for organization daily work updates.

---

## 📁 Project Structure

```
daily-work-tracker/
├── config/
│   └── db.js                  # MongoDB connection
├── models/
│   ├── User.js                # User schema
│   └── WorkEntry.js           # Work entry schema
├── middleware/
│   └── auth.js                # JWT protect + adminOnly
├── controllers/
│   ├── authController.js
│   ├── workController.js
│   └── adminController.js
├── routes/
│   ├── auth.js
│   ├── work.js
│   └── admin.js
├── utils/
│   ├── excelExport.js         # ExcelJS export helper
│   └── seed.js                # First admin seed script
├── .env.example
├── package.json
└── server.js
```

---

## ⚙️ Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
```bash
cp .env.example .env
# Edit .env with your MongoDB URI and JWT secret
```

### 3. Seed first admin user
```bash
npm run seed
# Mobile: 9999999999  |  Password: admin@123
```

### 4. Start the server
```bash
npm run dev      # development (nodemon)
npm start        # production
```

---

## 🔐 Authentication

All protected routes require:
```
Authorization: Bearer <JWT_TOKEN>
```

---

## 📡 API Endpoints

### Auth Routes (`/api/auth`)

| Method | Endpoint                     | Access  | Description               |
|--------|------------------------------|---------|---------------------------|
| POST   | `/api/auth/login`            | Public  | Login with mobile+password|
| GET    | `/api/auth/me`               | Private | Get own profile           |
| PUT    | `/api/auth/change-password`  | Private | Update own password       |

#### POST `/api/auth/login`
```json
{
  "mobile": "9876543210",
  "password": "yourpassword"
}
```
**Response:**
```json
{
  "success": true,
  "data": {
    "token": "eyJhbGci...",
    "user": { "id": "...", "name": "John", "mobile": "9876543210", "role": "user" }
  }
}
```

#### PUT `/api/auth/change-password`
```json
{
  "currentPassword": "oldpass",
  "newPassword": "newpass"
}
```

---

### Work Routes (`/api/work`) — Private

| Method | Endpoint             | Description                       |
|--------|----------------------|-----------------------------------|
| GET    | `/api/work`          | Get own entries (date filter)     |
| GET    | `/api/work/export`   | Export own entries to Excel       |
| POST   | `/api/work`          | Add new work entry                |
| PUT    | `/api/work/:id`      | Update a work entry               |
| DELETE | `/api/work/:id`      | Soft delete a work entry          |

#### POST `/api/work` — Add Entry
```json
{
  "workDate": "2024-01-15",      // optional — defaults to today
  "client": "Acme Corp",
  "project": "Website Redesign",
  "description": "Fixed login bug on mobile view",
  "type": "Bugs",                // Bugs | New | Revision
  "status": "WIP"                // PENDING | WIP | APPROVALPENDING | COMPLETE
}
```

#### GET `/api/work?from=2024-01-01&to=2024-01-31&page=1&limit=20`

#### GET `/api/work/export?from=2024-01-01&to=2024-01-31`
→ Downloads `.xlsx` file

#### DELETE `/api/work/:id`
Sets `isDeleted = true` and `deletedAt` (soft delete — data is preserved).

---

### Admin Routes (`/api/admin`) — Admin Only

| Method | Endpoint                            | Description                      |
|--------|-------------------------------------|----------------------------------|
| GET    | `/api/admin/users`                  | List all users                   |
| POST   | `/api/admin/users`                  | Create new user                  |
| PUT    | `/api/admin/users/:id/toggle-status`| Activate / deactivate user       |
| PUT    | `/api/admin/users/:id/reset-password`| Reset a user's password         |
| GET    | `/api/admin/work`                   | View any user's work entries     |
| GET    | `/api/admin/work/export`            | Export filtered entries to Excel |
| GET    | `/api/admin/stats`                  | Summary stats (status/type/user) |

#### POST `/api/admin/users` — Create User
```json
{
  "name": "Jane Doe",
  "mobile": "9876543210",
  "password": "jane@123",
  "role": "user"            // user | admin
}
```

#### GET `/api/admin/work?userId=<id>&from=2024-01-01&to=2024-01-31`
Omit `userId` to see all users.

#### GET `/api/admin/work/export?userId=<id>&from=2024-01-01&to=2024-01-31`
→ Downloads `.xlsx` file

#### GET `/api/admin/stats?from=2024-01-01&to=2024-01-31`
```json
{
  "data": {
    "totalEntries": 142,
    "byStatus": [
      { "_id": "COMPLETE", "count": 80 },
      { "_id": "WIP", "count": 35 }
    ],
    "byType": [
      { "_id": "New", "count": 70 },
      { "_id": "Bugs", "count": 45 }
    ],
    "byUser": [
      { "name": "Jane Doe", "mobile": "9876543210", "count": 28 }
    ]
  }
}
```

---

## 📊 Data Models

### User
| Field      | Type    | Notes                          |
|------------|---------|--------------------------------|
| name       | String  | Required                       |
| mobile     | String  | 10-digit, unique, login ID     |
| password   | String  | Plain text (as per requirement)|
| role       | String  | `user` or `admin`              |
| isActive   | Boolean | Admin can deactivate           |
| createdBy  | Ref     | Admin who created the user     |

### WorkEntry
| Field       | Type    | Notes                                  |
|-------------|---------|----------------------------------------|
| user        | Ref     | Owner                                  |
| workDate    | Date    | User-selected date (default: today)    |
| client      | String  | Required                               |
| project     | String  | Required                               |
| description | String  | Required                               |
| type        | Enum    | `Bugs`, `New`, `Revision`              |
| status      | Enum    | `PENDING`, `WIP`, `APPROVALPENDING`, `COMPLETE` |
| addedOn     | Date    | Server timestamp — immutable           |
| isDeleted   | Boolean | Soft delete flag                       |
| deletedAt   | Date    | Set on soft delete                     |

---

## 🔑 Type & Status Values

**Type:** `Bugs` · `New` · `Revision`

**Status:** `PENDING` · `WIP` · `APPROVALPENDING` · `COMPLETE`

---

## 📤 Excel Export Columns

`S.No | Employee | Mobile | Work Date | Client | Project | Description | Type | Status | Added On`

- Status and Type cells are color-coded
- Header row is frozen
- Auto-filter enabled on all columns
