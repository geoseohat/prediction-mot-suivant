import Anthropic from "@anthropic-ai/sdk";
import type { Config } from "@netlify/functions";

// Relais entre la page et Claude : la clé Anthropic reste ici, côté serveur.
// Variables à définir dans Netlify (portée « Functions ») :
//   ANTHROPIC_API_KEY  la clé Anthropic
//   CODE_ACCES         le code que la classe tape une fois dans la page

const LONGUEUR_MAX = 400;

function consigne(texte: string): string {
  return `Tu simules la couche de sortie d'un modèle de langage, pour une démonstration pédagogique en français.

Texte déjà écrit (il peut s'arrêter au milieu d'une phrase) :
«${texte}»

Donne les 10 mots qui ont le plus de chances de venir JUSTE APRÈS ce texte, triés du plus probable au moins probable.

Règles :
- Un seul mot par candidat, sans espace. Les formes élidées s'écrivent attachées au mot qui suit (ex. « m'endors », « l'eau »). Pas de ponctuation collée aux mots.
- Un signe de ponctuation seul (« . », « , », « ! » ou « ? ») n'est permis comme candidat que si une pause ou une fin de phrase est vraiment probable à cet endroit.
- Respecte la grammaire du texte : accords, conjugaison (après « je », un verbe conjugué à la 1re personne du singulier, ou un pronom complément), élisions.
- Respecte le sens et TOUT le contexte déjà écrit : chaque mot du texte compte, et un détail changé (par exemple « un chat en colère » au lieu de « un chat ») doit nettement changer la liste et les pourcentages.
- Majuscule seulement en début de phrase ou pour un nom propre. Pas de doublon.
- "pourcentage" = probabilité réaliste, estimée, qu'un vrai modèle de langage choisisse ce mot à cet endroit : nombre entre 0.1 et 95, au plus une décimale, strictement décroissant.
- La somme des 10 pourcentages ne dépasse pas 100 et laisse une part réaliste à tous les autres mots possibles.

Réponds UNIQUEMENT par ce JSON strict, sans aucun texte autour :
{"candidats":[{"mot":"…","pourcentage":0.0}]}`;
}

const json = (corps: object, status = 200) => Response.json(corps, { status });

export default async (req: Request) => {
  const attendu = Netlify.env.get("CODE_ACCES");
  const cle = Netlify.env.get("ANTHROPIC_API_KEY");
  if (!attendu || !cle) {
    return json({ erreur: "Le site n'est pas encore configuré : la clé Anthropic ou le code d'accès manque sur Netlify." }, 503);
  }
  if ((req.headers.get("x-code-acces") ?? "") !== attendu) {
    return json({ erreur: "Code d'accès incorrect ou manquant." }, 401);
  }

  let texte = "";
  try {
    const corps = await req.json();
    texte = String(corps?.texte ?? "").replace(/\s+/g, " ").trim();
  } catch {
    return json({ erreur: "Requête illisible." }, 400);
  }
  if (!texte || texte.length > LONGUEUR_MAX) {
    return json({ erreur: `La phrase doit contenir entre 1 et ${LONGUEUR_MAX} caractères.` }, 400);
  }

  const client = new Anthropic({ apiKey: cle });
  try {
    const reponse = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      messages: [{ role: "user", content: consigne(texte) }],
    });
    if (reponse.stop_reason === "refusal") {
      return json({ erreur: "Claude a refusé de compléter cette phrase. Essayez-en une autre." }, 422);
    }
    const sortie = reponse.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    return json({ texte: sortie });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) {
      return json({ erreur: "La clé Anthropic enregistrée sur Netlify est refusée." }, 502);
    }
    if (e instanceof Anthropic.RateLimitError) {
      return json({ erreur: "Trop de demandes en peu de temps. Patientez quelques secondes, puis réessayez." }, 429);
    }
    if (e instanceof Anthropic.APIError) {
      console.error("Erreur API Anthropic", e.status, e.message);
      return json({ erreur: `Claude n'a pas pu répondre (erreur ${e.status ?? "réseau"}).` }, 502);
    }
    console.error(e);
    return json({ erreur: "Erreur inattendue du relais." }, 500);
  }
};

export const config: Config = { path: "/api/predire", method: "POST" };
