import { route, startRouter, navigate } from "./router.js";
import { initAuth, signOut } from "./auth.js";
import { loginPage, signupPage, forgotPage, resetPage, settingsPage } from "./pages-auth.js";
import { materialsPage } from "./materials.js";
import { generatePage } from "./generate.js";
import { questionsPage } from "./questions.js";
import { assessmentsPage, builderPage } from "./assessments.js";
import { takePage, attemptPage } from "./exam.js";
import { resultsPage, reviewPage, analyticsPage } from "./results.js";
import { mistakesPage } from "./mistakes.js";
import { flashcardsPage } from "./flashcards.js";
import { dashboardPage } from "./dashboard.js";
import { toast } from "./ui.js";

const shell = document.querySelector(".shell");
const setCollapsed = (v) => {
  shell.dataset.collapsed = v;
  document.getElementById("collapse").setAttribute("aria-expanded", String(!v));
  try { localStorage.setItem("sidebar-collapsed", v); } catch {}
};
try { setCollapsed(localStorage.getItem("sidebar-collapsed") === "true"); } catch { setCollapsed(false); }
document.getElementById("collapse").addEventListener("click", () => setCollapsed(shell.dataset.collapsed !== "true"));
document.getElementById("menu").addEventListener("click", () => { shell.dataset.open = shell.dataset.open !== "true"; });
document.querySelector(".nav").addEventListener("click", (e) => { if (e.target.closest("a")) shell.dataset.open = "false"; });
addEventListener("keydown", (e) => { if (e.key === "Escape") shell.dataset.open = "false"; });
document.getElementById("signout").addEventListener("click", async () => {
  try { await signOut(); location.hash = "#/login"; } catch (e) { toast(e.message, "error"); }
});

route("/", dashboardPage, "private");
route("/materials", materialsPage, "private");
route("/generate", generatePage, "private");
route("/questions", questionsPage, "private");
route("/assessments", assessmentsPage, "private");
route("/assessments/new", builderPage, "private");
route("/assessments/edit", builderPage, "private");
route("/take", takePage, "private");
route("/attempt", attemptPage, "private");
route("/results", resultsPage, "private");
route("/review", reviewPage, "private");
route("/analytics", analyticsPage, "private");
route("/mistakes", mistakesPage, "private");
route("/flashcards", flashcardsPage, "private");
route("/settings", settingsPage, "private");
route("/login", loginPage, "guest");
route("/signup", signupPage, "guest");
route("/forgot", forgotPage, "guest");
route("/reset", resetPage, "open");

addEventListener("online", () => toast("Back online", "success"));
addEventListener("offline", () => toast("You are offline. Changes will not sync.", "error"));
await initAuth(() => navigate());
startRouter();
