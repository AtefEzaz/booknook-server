<div align="center">

# 📚 BookNook API

**The Express and MongoDB server behind BookNook, a small online library.**

[![Live API](https://img.shields.io/badge/Live%20API-Online-2f4a3c?style=for-the-badge)](https://booknook-server-orpin.vercel.app)
[![Client](https://img.shields.io/badge/Client-Live%20Site-7a2e2a?style=for-the-badge)](https://booknook-client-xi-vert.vercel.app)

![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express.js-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?logo=mongodb&logoColor=white)
![JWT](https://img.shields.io/badge/Auth-JWT-000000?logo=jsonwebtokens&logoColor=white)
![Vercel](https://img.shields.io/badge/Deployed%20on-Vercel-000000?logo=vercel&logoColor=white)

**Base URL:** https://booknook-server-orpin.vercel.app

</div>

---

## Table of Contents

- [About](#about)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [How Authentication Works](#how-authentication-works)
- [API Reference](#api-reference)
- [Data Model](#data-model)
- [Error Responses](#error-responses)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Project Structure](#project-structure)
- [Deployment](#deployment)
- [Author](#author)

## About

This is the backend of [BookNook](https://YOUR-CLIENT-URL.vercel.app). It stores books and borrow records in MongoDB and exposes exactly eight REST routes. Login itself is handled by the BookNook client (Better Auth); this server only checks the JWT that the client sends and decides what each member is allowed to do.

## Features

- **Eight focused routes** for books and borrows, with public reads and protected writes.
- **JWT validation** on every protected route. The member's identity is taken from the verified token, never from the request body.
- **Owner-only changes:** only the member who added a book can edit or delete it.
- **Live copy counts:** borrowing lowers a book's available copies by one and returning raises them by one, using MongoDB `$inc`.
- **No overselling:** the copy count is decreased only if copies are still available, in a single atomic update, so two members cannot take the last copy.
- **No double borrow:** a member cannot borrow the same book twice. The route checks first, and a unique index on book and member is the final guard. If the second step fails, the copy count is restored.
- **Safe edits:** a book's total copies cannot be set lower than the number currently borrowed.
- **Cleanup on delete:** deleting a book also removes its borrow records.
- **Fast lists:** an index on creation date keeps "newest first" queries quick.
- **Serverless ready:** runs locally with Node and on Vercel with the same code.

## Tech Stack

| Area               | Tools                                    |
| ------------------ | ---------------------------------------- |
| Runtime            | Node.js (ES modules)                     |
| Framework          | Express.js                               |
| Database           | MongoDB Atlas, official `mongodb` driver |
| Token verification | `jose` (remote JWKS)                     |
| Other              | `cors`, `dotenv`                         |
| Hosting            | Vercel                                   |

## How Authentication Works

```mermaid
sequenceDiagram
    participant B as Browser
    participant C as Client (Better Auth)
    participant S as This server
    B->>C: Log in
    C-->>B: Session and short-lived JWT
    B->>S: Request with Authorization: Bearer token
    S->>C: Fetch public keys (/api/auth/jwks), cached
    S->>S: Verify signature, read name and email
    S-->>B: 200 data, or 401 if the token is bad
```

1. The client signs members in and issues a short-lived JWT.
2. Every protected request carries `Authorization: Bearer <token>`.
3. This server verifies the token's signature against the client's public keys, fetched from `CLIENT_URL/api/auth/jwks`. No secret is shared between the two apps.
4. The verified `name` and `email` become the member's identity for that request.

## API Reference

| #   | Method | Route          | Access     | Purpose                        |
| --- | ------ | -------------- | ---------- | ------------------------------ |
| 1   | GET    | `/books`       | Public     | List books                     |
| 2   | GET    | `/books/:id`   | Public     | Get one book                   |
| 3   | POST   | `/books`       | JWT        | Add a book                     |
| 4   | PATCH  | `/books/:id`   | JWT, owner | Update a book                  |
| 5   | DELETE | `/books/:id`   | JWT, owner | Delete a book                  |
| 6   | POST   | `/borrows`     | JWT        | Borrow a book                  |
| 7   | GET    | `/borrows`     | JWT        | The signed-in member's borrows |
| 8   | DELETE | `/borrows/:id` | JWT        | Return a book                  |

Protected routes need this header:

```
Authorization: Bearer <jwt>
```

### `GET /books`

Query parameters, all optional:

| Parameter  | Example                        | Meaning                                 |
| ---------- | ------------------------------ | --------------------------------------- |
| `sort`     | `newest` (default) or `oldest` | Order by date added                     |
| `limit`    | `6`                            | Maximum books to return (capped at 100) |
| `category` | `Fiction`                      | Filter by category                      |
| `addedBy`  | `reader@example.com`           | Only books added by this member         |

```
GET /books?sort=newest&limit=6
```

### `POST /books`

```json
{
  "title": "The Quiet Hours",
  "author": "A. Writer",
  "category": "Fiction",
  "image": "https://i.ibb.co/example/cover.jpg",
  "description": "A short description of the book.",
  "totalCopies": 3
}
```

Categories allowed: `Fiction`, `Science`, `History`, `Kids`, `Others`. The server adds `addedBy`, `availableCopies`, `createdAt` and `updatedAt`. Returns `201` with the new book.

### `PATCH /books/:id`

Send any of `title`, `author`, `category`, `image`, `description`, `totalCopies`. Fields you leave out stay unchanged. Available copies are recalculated so borrowed copies are never lost.

### `POST /borrows`

```json
{ "bookId": "665f0c2e9b1e8a0012a4b7c1" }
```

Returns `201` with the borrow record. The return date is 14 days after the borrow date.

### `DELETE /borrows/:id`

Returns the book: removes the borrow record and adds one copy back. A member can only return their own borrows.

## Data Model

**`books`**

| Field                            | Type              | Notes                              |
| -------------------------------- | ----------------- | ---------------------------------- |
| `_id`                            | ObjectId          |                                    |
| `title`, `author`, `description` | string            |                                    |
| `category`                       | string            | One of the five allowed categories |
| `image`                          | string            | Cover image URL                    |
| `totalCopies`                    | number            | At least 1                         |
| `availableCopies`                | number            | Never below 0                      |
| `addedBy`                        | `{ name, email }` | Taken from the JWT                 |
| `createdAt`, `updatedAt`         | date              |                                    |

**`borrows`**

| Field                      | Type     | Notes                                      |
| -------------------------- | -------- | ------------------------------------------ |
| `_id`                      | ObjectId |                                            |
| `bookId`                   | string   | The book's id                              |
| `bookTitle`, `bookImage`   | string   | Copied from the book                       |
| `userEmail`, `userName`    | string   | Taken from the JWT                         |
| `borrowDate`, `returnDate` | date     | Return date is the due date, 14 days later |

**Indexes**

- `borrows`: unique on `{ bookId, userEmail }` (blocks double borrowing)
- `books`: `{ createdAt: -1 }` (fast newest-first lists)

Member accounts and sessions are stored by the client's authentication layer in the same database.

## Error Responses

Every error returns JSON in the form `{ "message": "..." }`.

| Status | When                                            |
| ------ | ----------------------------------------------- |
| `400`  | Missing or invalid fields, or a malformed id    |
| `401`  | Missing, invalid or expired token               |
| `403`  | Trying to edit or delete a book you did not add |
| `404`  | Book or borrow record not found                 |
| `409`  | Already borrowed, or no copies left             |
| `500`  | Unexpected server error                         |

## Getting Started

**Requirements:** Node.js 20 or newer, a MongoDB Atlas cluster, and the BookNook client running (it supplies the public keys used to verify tokens).

```bash
# install dependencies
npm install

# add your .env file (see below), then start with auto-reload
npm run dev
```

The API runs at `http://localhost:5000`. Opening `/books` in a browser should return a JSON list.

| Command       | Purpose                |
| ------------- | ---------------------- |
| `npm run dev` | Start with auto-reload |
| `npm start`   | Start normally         |

## Environment Variables

Create `.env` in the project root:

```env
MONGODB_URI=
MONGODB_DB=booknook
CLIENT_URL=http://localhost:3000
PORT=5000
```

| Name          | Purpose                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `MONGODB_URI` | MongoDB Atlas connection string                                                                                             |
| `MONGODB_DB`  | Database name (use the same one as the client)                                                                              |
| `CLIENT_URL`  | The client's address. Used for CORS and to fetch the public keys. Use `https`, no trailing slash and no port in production. |
| `PORT`        | Local port only. Vercel ignores it.                                                                                         |

Never commit `.env`.

## Project Structure

```
booknook-server/
├── index.js        routes, JWT check and database connection
├── vercel.json     Vercel routing
├── package.json
└── .env            local settings (not committed)
```

## Deployment

1. Push this repository to GitHub and import it in Vercel.
2. Add `MONGODB_URI`, `MONGODB_DB` and `CLIENT_URL` as environment variables.
3. In MongoDB Atlas, allow network access from anywhere so Vercel can connect.
4. In Vercel, turn off Deployment Protection so the API is reachable.
5. After the client is deployed, set `CLIENT_URL` to its live URL and redeploy this project.

## Author

**Atef Akbar Ezaz**, Junior Full-Stack Developer

Portfolio: https://atef-akbar-ezaz.vercel.app

<div align="center">

Add a book, borrow a book, return a book.

</div>
