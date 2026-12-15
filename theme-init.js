// Apply the saved appearance before styles paint. No financial data is read.
try {
  const preference = localStorage.getItem("mafiko.preferences.theme");
  if (preference === "light" || preference === "dark") document.documentElement.dataset.theme = preference;
} catch { /* storage unavailable: CSS follows system preference */ }
