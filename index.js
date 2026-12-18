import express from "express";
import cors from "cors";
import Database from "better-sqlite3";

const app = express();
app.use(cors());
app.use(express.json());

const db = new Database("bus.db");

app.get("/buses", (req, res) => {
  const buses = db.prepare("SELECT * FROM buses ORDER BY id").all();
  res.json(buses);
});

app.get("/buses/:id", (req, res) => {
  const bus = db.prepare("SELECT * FROM buses WHERE id = ?").get(req.params.id);
  if (!bus) {
    return res.status(404).json({ errorMessage: "No bus" });
  }
  res.json(bus);
});

app.get("/buses/:id/bookings", (req, res) => {
  const bus = db
    .prepare("SELECT id FROM buses WHERE id = ?")
    .get(req.params.id);
  if (!bus) {
    return res.status(404).json({ errorMessage: "No bus" });
  }

  const bookings = db
    .prepare(
      `SELECT
        bookings.id,
        bookings.customer,
        bookings.quantity,
        buses.price * bookings.quantity AS total
      FROM bookings
      JOIN buses ON bookings.bus_id = buses.id
      WHERE bookings.bus_id = ?
      ORDER BY bookings.id`,
    )
    .all(req.params.id);

  res.json(bookings);
});

const createBooking = db.transaction((busId, customer, quantity) => {
  const bus = db.prepare("SELECT * FROM buses WHERE id = ?").get(busId);
  if (!bus) {
    return { status: 404, errorMessage: "No bus" };
  }
  if (bus.seats === 0) {
    return { status: 400, errorMessage: "No seats" };
  }
  if (quantity > bus.seats) {
    return { status: 400, errorMessage: `Only ${bus.seats} seats left` };
  }

  db.prepare("UPDATE buses SET seats = seats - ? WHERE id = ?").run(
    quantity,
    busId,
  );

  const result = db
    .prepare(
      "INSERT INTO bookings (bus_id, customer, quantity) VALUES (?, ?, ?)",
    )
    .run(busId, customer, quantity);

  return { status: 201, lastCreatedId: result.lastInsertRowid };
});

app.post("/buses/:id/bookings", (req, res) => {
  const { customer, quantity } = req.body ?? {};

  if (!customer || typeof customer !== "string" || !customer.trim()) {
    return res.status(400).json({ errorMessage: "Enter name" });
  }

  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < 1
  ) {
    return res.status(400).json({ errorMessage: "Seat number incorrect" });
  }

  const result = createBooking(req.params.id, customer.trim(), quantity);
  if (result.errorMessage) {
    return res
      .status(result.status)
      .json({ errorMessage: result.errorMessage });
  }

  res.status(201).json({ lastCreatedId: result.lastCreatedId });
});

const cancelBooking = db.transaction((bookingId) => {
  const booking = db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId);

  if (!booking) {
    return { status: 404, errorMessage: "Can't find order" };
  }

  db.prepare("DELETE FROM bookings WHERE id = ?").run(bookingId);
  db.prepare("UPDATE buses SET seats = seats + ? WHERE id = ?").run(
    booking.quantity,
    booking.bus_id,
  );

  return { status: 200, deletedId: booking.id };
});

app.delete("/bookings/:id", (req, res) => {
  const result = cancelBooking(req.params.id);
  if (result.errorMessage) {
    return res
      .status(result.status)
      .json({ errorMessage: result.errorMessage });
  }
  res.json({ deletedId: result.deletedId });
});

app.get("/stats", (req, res) => {
  const row = db
    .prepare(
      `SELECT
        COUNT(*) AS bookings,
        COALESCE(SUM(bookings.quantity), 0) AS seats,
        COALESCE(SUM(buses.price * bookings.quantity), 0) AS revenue
      FROM bookings
      JOIN buses ON bookings.bus_id = buses.id`,
    )
    .get();

  res.json(row);
});

const updateBooking = db.transaction((bookingId, newQuantity) => {
  const booking = db
    .prepare("SELECT * FROM bookings WHERE id = ?")
    .get(bookingId);
  if (!booking) {
    return { status: 404, errorMessage: "Can't find order" };
  }

  const bus = db
    .prepare("SELECT * FROM buses WHERE id = ?")
    .get(booking.bus_id);
  const diff = newQuantity - booking.quantity;

  if (diff > bus.seats) {
    return { status: 400, errorMessage: `Only ${bus.seats} seats left` };
  }

  db.prepare("UPDATE bookings SET quantity = ? WHERE id = ?").run(
    newQuantity,
    bookingId,
  );
  db.prepare("UPDATE buses SET seats = seats - ? WHERE id = ?").run(
    diff,
    booking.bus_id,
  );

  return { status: 200, updatedId: booking.id, quantity: newQuantity };
});

app.put("/bookings/:id", (req, res) => {
  const { quantity } = req.body ?? {};
  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < 1
  ) {
    return res.status(400).json({ errorMessage: "Seat number incorrect" });
  }

  const result = updateBooking(req.params.id, quantity);
  if (result.errorMessage) {
    return res
      .status(result.status)
      .json({ errorMessage: result.errorMessage });
  }
  res.json({ updatedId: result.updatedId, quantity: result.quantity });
});

app.listen(4000, () => {
  console.log("Bus server running on http://localhost:4000");
});
