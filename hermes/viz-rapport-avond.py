# Hermes-taak, elke avond om 22:00: analyse van alle video's. De studio laat Claude ervan leren (LESSEN.md).
# Haalt eerst de nieuwste cijfers op bij Buffer en Composio (alleen lezen) en drukt het rapport af;
# Hermes stuurt die uitvoer naar Telegram, en niets als er niets is. Er wordt nooit iets gepost of gewijzigd.
import subprocess, sys
sys.stdout.reconfigure(encoding="utf-8")  # Nederlandse tekens goed naar Telegram
NODE = r"C:\Program Files\nodejs\node.exe"
MAP = r"C:\Users\b.boekwa\Apps\visualizer-studio\bode"
try:
    r = subprocess.run([NODE, MAP + r"\bode.mjs", "--rapport", "avond"], cwd=MAP,
                       capture_output=True, text=True, encoding="utf-8", timeout=1500,
                       creationflags=subprocess.CREATE_NO_WINDOW)
except Exception as e:
    print(f"Avondrapport van de visualizers maken lukte niet: {e}")
    sys.exit(1)
# Alleen het rapport doorsturen, niet de logregels van het ophalen.
regels = [l for l in r.stdout.splitlines() if not l[:4].isdigit()]
rapport = "\n".join(regels).strip()
if rapport.startswith("Er zijn nog geen cijfers"):  # nog geen accounts gekoppeld: dan geen bericht
    sys.exit(0)
print(rapport or f"Avondrapport van de visualizers maken lukte niet: {r.stderr.strip()[-300:]}")
sys.exit(0 if r.returncode == 0 else 1)
