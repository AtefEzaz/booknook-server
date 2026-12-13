import "dotenv/config";
import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import { createRemoteJWKSet, jwtVerify } from "jose";

const app = express();
app.use(cors({ origin: process.env.CLIENT_URL }));
app.use(express.json());

const CATEGORIES = ["Fiction", "Science", "History", "Kids", "Others"];
const LOAN_DAYS = 14;

// ---------- JWT (verified against BetterAuth's JWKS) ----------
const JWKS = createRemoteJWKSet(
  new URL(`${process.env.CLIENT_URL}/api/auth/jwks`),
);

async function verifyJwt(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: "Please log in first." });
  try {
    const { payload } = await jwtVerify(token, JWKS);
    req.user = { email: payload.email, name: payload.name };
    next();
  } catch {
    res.status(401).json({ message: "Session expired. Please log in again." });
  }
}

// ---------- Database ----------
let dbPromise;
function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const client = new MongoClient(process.env.MONGODB_URI);
      await client.connect();
      const db = client.db(process.env.MONGODB_DB || "booknook");
      await db
        .collection("borrows")
        .createIndex({ bookId: 1, userEmail: 1 }, { unique: true });
      await db.collection("books").createIndex({ createdAt: -1 });
      return db;
    })().catch((e) => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

app.use(async (req, res, next) => {
  try {
    req.db = await getDb();
    next();
  } catch (e) {
    next(e);
  }
});

const oid = (id) => (ObjectId.isValid(id) ? new ObjectId(id) : null);

app.get("/", (req, res) => res.send("BookNook API is running"));

// ---------- BOOKS ----------
// 1. GET /books (public)  ?sort=newest|oldest &limit=6 &category=Fiction &addedBy=email
app.get("/books", async (req, res) => {
  const { sort, limit, category, addedBy } = req.query;
  const filter = {};
  if (category && category !== "All") filter.category = category;
  if (addedBy) filter["addedBy.email"] = addedBy;

  let cursor = req.db
    .collection("books")
    .find(filter)
    .sort({ createdAt: sort === "oldest" ? 1 : -1 });
  const n = Number(limit);
  if (n > 0) cursor = cursor.limit(Math.min(n, 100));
  res.json(await cursor.toArray());
});

// 2. GET /books/:id
app.get("/books/:id", async (req, res) => {
  const _id = oid(req.params.id);
  if (!_id) return res.status(400).json({ message: "Invalid book id." });
  const book = await req.db.collection("books").findOne({ _id });
  if (!book) return res.status(404).json({ message: "Book not found." });
  res.json(book);
});

// 3. POST /books (JWT)
app.post("/books", verifyJwt, async (req, res) => {
  const { title, author, category, image, description, totalCopies } = req.body;
  const total = Number(totalCopies);
  if (
    !title?.trim() ||
    !author?.trim() ||
    !image ||
    !description?.trim() ||
    !CATEGORIES.includes(category) ||
    !Number.isInteger(total) ||
    total < 1
  ) {
    return res
      .status(400)
      .json({ message: "Please fill in all fields correctly." });
  }
  const now = new Date();
  const doc = {
    title: title.trim(),
    author: author.trim(),
    category,
    image,
    description: description.trim(),
    totalCopies: total,
    availableCopies: total,
    addedBy: { name: req.user.name, email: req.user.email },
    createdAt: now,
    updatedAt: now,
  };
  const result = await req.db.collection("books").insertOne(doc);
  res.status(201).json({ ...doc, _id: result.insertedId });
});

// 4. PATCH /books/:id (JWT, owner only)
app.patch("/books/:id", verifyJwt, async (req, res) => {
  const _id = oid(req.params.id);
  if (!_id) return res.status(400).json({ message: "Invalid book id." });
  const books = req.db.collection("books");
  const book = await books.findOne({ _id });
  if (!book) return res.status(404).json({ message: "Book not found." });
  if (book.addedBy.email !== req.user.email) {
    return res
      .status(403)
      .json({ message: "You can only edit your own books." });
  }

  const { title, author, category, image, description, totalCopies } = req.body;
  const total = Number(totalCopies ?? book.totalCopies);
  const borrowed = book.totalCopies - book.availableCopies;
  if (!Number.isInteger(total) || total < 1) {
    return res.status(400).json({ message: "Total copies must be 1 or more." });
  }
  if (total < borrowed) {
    return res.status(400).json({
      message: `${borrowed} copies are currently borrowed, so total can't be lower.`,
    });
  }
  if (category && !CATEGORIES.includes(category)) {
    return res.status(400).json({ message: "Invalid category." });
  }

  const updated = await books.findOneAndUpdate(
    { _id },
    {
      $set: {
        title: title?.trim() || book.title,
        author: author?.trim() || book.author,
        category: category || book.category,
        image: image || book.image,
        description: description?.trim() || book.description,
        totalCopies: total,
        availableCopies: total - borrowed,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  res.json(updated);
});

// 5. DELETE /books/:id (JWT, owner only)
app.delete("/books/:id", verifyJwt, async (req, res) => {
  const _id = oid(req.params.id);
  if (!_id) return res.status(400).json({ message: "Invalid book id." });
  const books = req.db.collection("books");
  const book = await books.findOne({ _id });
  if (!book) return res.status(404).json({ message: "Book not found." });
  if (book.addedBy.email !== req.user.email) {
    return res
      .status(403)
      .json({ message: "You can only delete your own books." });
  }
  await books.deleteOne({ _id });
  await req.db.collection("borrows").deleteMany({ bookId: String(_id) });
  res.json({ message: "Book deleted." });
});

// ---------- BORROWS ----------
// 6. POST /borrows (JWT)
app.post("/borrows", verifyJwt, async (req, res) => {
  const { bookId } = req.body;
  const _id = oid(bookId);
  if (!_id) return res.status(400).json({ message: "Invalid book id." });

  const books = req.db.collection("books");
  const borrows = req.db.collection("borrows");
  const userEmail = req.user.email;

  if (await borrows.findOne({ bookId, userEmail })) {
    return res
      .status(409)
      .json({ message: "You have already borrowed this book." });
  }

  const book = await books.findOneAndUpdate(
    { _id, availableCopies: { $gt: 0 } },
    { $inc: { availableCopies: -1 } },
    { returnDocument: "after" },
  );
  if (!book) {
    const exists = await books.findOne({ _id });
    return exists
      ? res.status(409).json({ message: "No copies left right now." })
      : res.status(404).json({ message: "Book not found." });
  }

  const borrowDate = new Date();
  const returnDate = new Date(
    borrowDate.getTime() + LOAN_DAYS * 24 * 60 * 60 * 1000,
  );
  const doc = {
    bookId,
    bookTitle: book.title,
    bookImage: book.image,
    userEmail,
    userName: req.user.name,
    borrowDate,
    returnDate,
  };
  try {
    const result = await borrows.insertOne(doc);
    res.status(201).json({ ...doc, _id: result.insertedId });
  } catch (err) {
    await books.updateOne({ _id }, { $inc: { availableCopies: 1 } }); // rollback
    if (err.code === 11000) {
      return res
        .status(409)
        .json({ message: "You have already borrowed this book." });
    }
    throw err;
  }
});

// 7. GET /borrows (JWT, own borrows only)
app.get("/borrows", verifyJwt, async (req, res) => {
  const list = await req.db
    .collection("borrows")
    .find({ userEmail: req.user.email })
    .sort({ borrowDate: -1 })
    .toArray();
  res.json(list);
});

// 8. DELETE /borrows/:id (JWT) = return book
app.delete("/borrows/:id", verifyJwt, async (req, res) => {
  const _id = oid(req.params.id);
  if (!_id) return res.status(400).json({ message: "Invalid borrow id." });
  const borrow = await req.db
    .collection("borrows")
    .findOneAndDelete({ _id, userEmail: req.user.email });
  if (!borrow)
    return res.status(404).json({ message: "Borrow record not found." });
  await req.db
    .collection("books")
    .updateOne(
      { _id: new ObjectId(borrow.bookId) },
      { $inc: { availableCopies: 1 } },
    );
  res.json({ message: "Book returned." });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: "Server error. Please try again." });
});

const PORT = process.env.PORT || 5000;
if (!process.env.VERCEL)
  app.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));

export default app;
