// Openbare instellingen van de studio. De publieke sleutel (publishable/anon)
// mag in de app staan: Supabase laat alleen door wat de regels in
// supabase/schema.sql toestaan. Zet hier NOOIT de geheime sleutel.
// Leeg = proefversie met voorbeelden, alleen op dit toestel.
window.STUDIO = {
  supabaseUrl: "",
  supabaseKey: "",
  // Openbare sleutel voor meldingen (het geheime deel staat alleen in bode/.env).
  pushSleutel: "",
};
