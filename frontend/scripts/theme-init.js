// Apply the saved appearance before styles paint. No financial data is read.
try {
  const preference = localStorage.getItem("mafiko.preferences.theme");
  if (preference === "light" || preference === "dark") document.documentElement.dataset.theme = preference;
} catch { /* storage unavailable: CSS follows system preference */ }
// Match the runtime seasonal resolver, using the device's local calendar.
// Automatic Christmas is active 15–26 December, even without storage.
let seasonPreference = "auto";
try { seasonPreference = localStorage.getItem("mafiko.preferences.season"); } catch { /* calendar default */ }
const seasonDate = new Date();
if (seasonPreference === "christmas" ||
    (seasonPreference !== "classic" && seasonDate.getMonth() === 11 && seasonDate.getDate() >= 15 && seasonDate.getDate() <= 26)) {
  document.documentElement.dataset.season = "christmas";
}
