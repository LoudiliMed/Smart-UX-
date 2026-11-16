import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";

// Polyfill TextEncoder / TextDecoder / ReadableStream pour jsdom (fournis par Node)
const { TextEncoder: NodeTextEncoder, TextDecoder: NodeTextDecoder } = require("util");
if (typeof global.TextEncoder === "undefined") global.TextEncoder = NodeTextEncoder;
if (typeof global.TextDecoder === "undefined") global.TextDecoder = NodeTextDecoder;
if (typeof global.ReadableStream === "undefined") {
  global.ReadableStream = require("stream/web").ReadableStream;
}

import { ChatPanel } from "../components/chat/ChatPanel";

// Flux SSE de Doctor AI : des fragments { t }, puis { fin, sources, verification, meta }
function mockDoctorAI(fragments, fin) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const t of fragments) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ t })}\n\n`));
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ fin: true, ...fin })}\n\n`));
      controller.close();
    },
  });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, body: stream });
}

const DUPONT = { patient_id: 1, first_name: "Jean", last_name: "Dupont" };
const NGUYEN = { patient_id: 6, first_name: "Thi Lan", last_name: "Nguyen" };
const SOURCE = { id: "CST-3", libelle: "Constantes du 04/03/2026", texte: "Constantes de Jean Dupont, 04/03/2026 : poids 79.5 kg" };

const poser = async (question) => {
  await userEvent.type(screen.getByPlaceholderText(/Question sur un ou plusieurs patients/i), question);
  await userEvent.click(screen.getByRole("button", { name: /envoyer/i }));
};

afterEach(() => jest.clearAllMocks());

describe("Doctor AI — conversation", () => {
  test("seule la question part au serveur : le contexte est construit côté serveur", async () => {
    mockDoctorAI(["Poids : 79,5 kg ", "[CST-3]."], { sources: [SOURCE], verification: { ok: true, invalides: [], problemes: [] } });
    render(<ChatPanel patient={DUPONT} />);
    await poser("Quel est le poids de M. Dupont ?");

    await waitFor(() => expect(screen.getByText(/Poids : 79,5 kg/)).toBeInTheDocument());
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/api\/doctor-ai$/);
    const corps = JSON.parse(options.body);
    expect(corps).toMatchObject({ question: "Quel est le poids de M. Dupont ?", focus_patient_id: 1, historique: [] });
    expect(JSON.stringify(corps)).not.toMatch(/system/);
  });

  test("les sources citées deviennent des pastilles qui affichent l'extrait du dossier", async () => {
    mockDoctorAI(["Poids : 79,5 kg [CST-3]."], { sources: [SOURCE], verification: { ok: true, invalides: [], problemes: [] } });
    render(<ChatPanel patient={DUPONT} />);
    await poser("Poids ?");

    const pastille = await screen.findByRole("button", { name: "CST-3" });
    await userEvent.click(pastille);
    expect(screen.getByText(/poids 79.5 kg/)).toBeInTheDocument();
    expect(screen.getByText(/✓ Vérifié/)).toBeInTheDocument();
  });

  test("une affirmation non confirmée par les sources est signalée « À vérifier »", async () => {
    mockDoctorAI(["Poids : 82 kg [CST-3]."], {
      sources: [SOURCE],
      verification: { ok: false, invalides: [], problemes: [{ texte: "Poids : 82 kg [CST-3].", statut: "chiffre_non_retrouve", chiffres: ["82"] }] },
    });
    render(<ChatPanel patient={DUPONT} />);
    await poser("Poids ?");

    expect(await screen.findByText(/À vérifier/)).toBeInTheDocument();
    expect(screen.getByText(/valeur 82 absente du dossier/)).toBeInTheDocument();
    expect(screen.queryByText(/✓ Vérifié/)).not.toBeInTheDocument();
  });

  test("changer de patient ne vide plus la conversation (contexte global)", async () => {
    mockDoctorAI(["Réponse."], { sources: [], verification: { ok: true, invalides: [], problemes: [] } });
    const { rerender } = render(<ChatPanel patient={DUPONT} />);
    await poser("Question");
    await screen.findByText("Réponse.");

    rerender(<ChatPanel patient={NGUYEN} />);
    expect(screen.getByText("Réponse.")).toBeInTheDocument();
    expect(screen.getByText(/Thi Lan Nguyen/)).toBeInTheDocument();
  });
});

describe("UX-01 : tiroir latéral", () => {
  test("le conteneur est fixé à droite quand chatOpen est fourni", () => {
    render(<ChatPanel patient={null} chatOpen={true} />);
    expect(screen.getByTestId("chat-drawer")).toHaveStyle({ position: "fixed", right: "0px" });
  });
});
