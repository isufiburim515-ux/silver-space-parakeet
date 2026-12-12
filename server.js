require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const Stripe = require("stripe");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(process.env.DB_FILE || path.join(dataDir, "alh-gp.sqlite"));
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS packages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, name TEXT NOT NULL,
 ram TEXT NOT NULL, cpu TEXT NOT NULL, storage TEXT NOT NULL, price_cents INTEGER NOT NULL,
 active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, package_id INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', stripe_session_id TEXT, panel_server_id TEXT,
 panel_identifier TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(package_id) REFERENCES packages(id)
);
`);
const count = db.prepare("SELECT COUNT(*) n FROM packages").get().n;
if (!count) {
  const add = db.prepare("INSERT INTO packages(game,name,ram,cpu,storage,price_cents) VALUES(?,?,?,?,?,?)");
  [
    ["FiveM","FiveM Starter","8 GB","Ryzen vCPU x2","50 GB NVMe",1299],
    ["FiveM","FiveM Pro","16 GB","Ryzen vCPU x4","100 GB NVMe",2499],
    ["CS2","CS2 Starter","8 GB","Ryzen vCPU x2","40 GB NVMe",999],
    ["CS 1.6","CS 1.6 Classic","2 GB","Ryzen vCPU x1","20 GB NVMe",499],
    ["SA-MP","SA-MP Starter","2 GB","Ryzen vCPU x1","20 GB NVMe",499]
  ].forEach(p => add.run(...p));
}
const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase();
if (adminEmail && process.env.ADMIN_PASSWORD && !db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail)) {
  const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12);
  db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'admin')")
    .run(process.env.ADMIN_NAME || "ALH-GP Admin", adminEmail, hash);
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/stripe/webhook", express.raw({ type: "application/json" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000 }
}));
app.use((req,res,next) => {
  res.locals.user = req.session.user || null;
  res.locals.money = cents => `€${(cents/100).toFixed(2)}`;
  next();
});
const authLimiter = rateLimit({ windowMs: 15*60*1000, limit: 20, standardHeaders: true, legacyHeaders: false });
function requireAuth(req,res,next){ if(!req.session.user) return res.redirect("/login"); next(); }
function requireAdmin(req,res,next){ if(!req.session.user || req.session.user.role !== "admin") return res.status(403).render("error",{message:"Nuk ke leje për këtë faqe."}); next(); }
function flashRedirect(req,res,url,msg){ req.session.notice=msg; res.redirect(url); }
app.use((req,res,next)=>{ res.locals.notice=req.session.notice; delete req.session.notice; next(); });

app.get("/", (req,res) => {
 const packages = db.prepare("SELECT * FROM packages WHERE active=1 ORDER BY game, price_cents").all();
 res.render("home",{packages});
});
app.get("/register",(req,res)=>res.render("auth",{mode:"register"}));
app.post("/register",authLimiter,async(req,res)=>{
 const name=(req.body.name||"").trim(), email=(req.body.email||"").trim().toLowerCase(), password=req.body.password||"";
 if(!name || !email || password.length<10) return res.status(400).render("auth",{mode:"register",error:"Plotëso të gjitha fushat. Fjalëkalimi duhet të ketë së paku 10 karaktere."});
 try{
  const hash=await bcrypt.hash(password,12);
  const result=db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(name,email,hash);
  req.session.user={id:Number(result.lastInsertRowid),name,email,role:"customer"};
  res.redirect("/dashboard");
 }catch(e){ res.status(400).render("auth",{mode:"register",error:"Ky email mund të jetë i regjistruar tashmë."}); }
});
app.get("/login",(req,res)=>res.render("auth",{mode:"login"}));
app.post("/login",authLimiter,async(req,res)=>{
 const email=(req.body.email||"").trim().toLowerCase();
 const user=db.prepare("SELECT * FROM users WHERE email=?").get(email);
 if(!user || !(await bcrypt.compare(req.body.password||"",user.password_hash))) return res.status(401).render("auth",{mode:"login",error:"Email ose fjalëkalim i pasaktë."});
 req.session.regenerate(err=>{
  if(err) return res.status(500).send("Gabim gjatë hyrjes.");
  req.session.user={id:user.id,name:user.name,email:user.email,role:user.role};
  res.redirect(user.role==="admin"?"/admin":"/dashboard");
 });
});
app.post("/logout",requireAuth,(req,res)=>req.session.destroy(()=>res.redirect("/")));

app.get("/dashboard",requireAuth,(req,res)=>{
 const orders=db.prepare(`SELECT o.*,p.game,p.name package_name,p.ram,p.cpu,p.storage,p.price_cents
 FROM orders o JOIN packages p ON p.id=o.package_id WHERE o.user_id=? ORDER BY o.id DESC`).all(req.session.user.id);
 res.render("dashboard",{orders});
});
app.post("/order/:id",requireAuth,async(req,res)=>{
 const pack=db.prepare("SELECT * FROM packages WHERE id=? AND active=1").get(Number(req.params.id));
 if(!pack) return res.status(404).render("error",{message:"Paketa nuk u gjet."});
 if(!process.env.STRIPE_SECRET_KEY) return flashRedirect(req,res,"/dashboard","Pagesat nuk janë konfiguruar ende. Kontakto administratorin.");
 const stripe=Stripe(process.env.STRIPE_SECRET_KEY);
 const result=db.prepare("INSERT INTO orders(user_id,package_id,status) VALUES(?,?,'pending')").run(req.session.user.id,pack.id);
 const orderId=Number(result.lastInsertRowid);
 try{
  const checkout=await stripe.checkout.sessions.create({
   mode:"payment", payment_method_types:["card"],
   line_items:[{quantity:1,price_data:{currency:"eur",unit_amount:pack.price_cents,product_data:{name:`ALH-GP ${pack.game} - ${pack.name}`,description:`${pack.ram} RAM · ${pack.cpu} · ${pack.storage}`}}}],
   success_url:`${BASE_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
   cancel_url:`${BASE_URL}/payment/cancel`,
   client_reference_id:String(orderId), metadata:{order_id:String(orderId),user_id:String(req.session.user.id)}
  });
  db.prepare("UPDATE orders SET stripe_session_id=? WHERE id=?").run(checkout.id,orderId);
  res.redirect(303,checkout.url);
 }catch(e){ db.prepare("UPDATE orders SET status='payment_error' WHERE id=?").run(orderId); res.status(500).render("error",{message:"Nuk u krijua pagesa. Kontrollo konfigurimin e Stripe."}); }
});
app.get("/payment/success",requireAuth,(req,res)=>res.render("message",{title:"Pagesa po verifikohet",message:"Stripe do ta konfirmojë pagesën përmes webhook. Rifresko panelin pas pak."}));
app.get("/payment/cancel",requireAuth,(req,res)=>res.render("message",{title:"Pagesa u anulua",message:"Nuk u tërhoq pagesë. Mund të provosh përsëri nga paketat."}));

// Stripe webhook: the order becomes paid only after a verified Stripe event.
app.post("/stripe/webhook",(req,res)=>{
 if(!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(400).send("Stripe webhook is not configured");
 const stripe=Stripe(process.env.STRIPE_SECRET_KEY);
 let event;
 try{ event=stripe.webhooks.constructEvent(req.body,req.headers["stripe-signature"],process.env.STRIPE_WEBHOOK_SECRET); }
 catch(err){ return res.status(400).send(`Webhook signature error: ${err.message}`); }
 if(event.type==="checkout.session.completed"){
  const sessionObj=event.data.object;
  if(sessionObj.payment_status==="paid" && sessionObj.metadata.order_id){
   db.prepare("UPDATE orders SET status='paid' WHERE id=? AND stripe_session_id=?")
     .run(Number(sessionObj.metadata.order_id),sessionObj.id);
  }
 }
 res.json({received:true});
});

app.get("/admin",requireAdmin,(req,res)=>{
 const orders=db.prepare(`SELECT o.*,u.name customer_name,u.email,p.game,p.name package_name
 FROM orders o JOIN users u ON u.id=o.user_id JOIN packages p ON p.id=o.package_id ORDER BY o.id DESC`).all();
 const users=db.prepare("SELECT id,name,email,role,created_at FROM users ORDER BY id DESC").all();
 const packages=db.prepare("SELECT * FROM packages ORDER BY game,price_cents").all();
 res.render("admin",{orders,users,packages});
});
app.post("/admin/package",requireAdmin,(req,res)=>{
 const {game,name,ram,cpu,storage,price}=req.body;
 const priceCents=Math.round(Number(price)*100);
 if(!game||!name||!ram||!cpu||!storage||!Number.isFinite(priceCents)||priceCents<1) return flashRedirect(req,res,"/admin","Të dhënat e paketës nuk janë valide.");
 db.prepare("INSERT INTO packages(game,name,ram,cpu,storage,price_cents) VALUES(?,?,?,?,?,?)").run(game,name,ram,cpu,storage,priceCents);
 flashRedirect(req,res,"/admin","Paketa u shtua.");
});
app.post("/admin/package/:id/toggle",requireAdmin,(req,res)=>{
 db.prepare("UPDATE packages SET active=CASE active WHEN 1 THEN 0 ELSE 1 END WHERE id=?").run(Number(req.params.id));
 res.redirect("/admin");
});
app.post("/admin/order/:id",requireAdmin,(req,res)=>{
 const status=req.body.status;
 if(!["paid","provisioning","active","suspended","cancelled"].includes(status)) return res.redirect("/admin");
 db.prepare("UPDATE orders SET status=?,panel_server_id=?,panel_identifier=? WHERE id=?")
 .run(status,(req.body.panel_server_id||"").trim(),(req.body.panel_identifier||"").trim(),Number(req.params.id));
 res.redirect("/admin");
});
app.get("/health",(req,res)=>res.json({ok:true,service:"ALH-GP"}));
app.use((req,res)=>res.status(404).render("error",{message:"Faqja nuk u gjet."}));
app.use((err,req,res,next)=>{ console.error(err); res.status(500).render("error",{message:"Ndodhi një gabim i papritur."}); });

app.listen(PORT,()=>console.log(`ALH-GP running at ${BASE_URL}`));
