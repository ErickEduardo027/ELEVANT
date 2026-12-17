import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ElevantApiError, type ContractDocumentResponse } from "@elevant/api-client";
import { AirlineContractSignature } from "@/components/portal/AirlineContractSignature";
import { contractProblem } from "@/lib/contract-problems";
import { FIELD, PRIMARY_BUTTON, portalDeclarations } from "./support/portal-styles";

const sha = "c".repeat(64);
const document: ContractDocumentResponse = { contractId: "c-1", versionId: "v-1", contractCode: "CT-001",
  contractStatus: "Active", airlineName: "Demo Airlines", airlineCode: "ZZ", airlineLegalName: null, versionNumber: 1,
  versionStatus: "Approved", validFrom: "2026-01-01", validTo: null, currencyCode: "USD", stations: ["PUJ · Punta Cana"],
  rates: [], terms: null, signedOn: null, signatures: [], contentSha256: sha, signableBy: "Airline",
  validity: { renewalMode: "Automatic", renewalTermMonths: 12, renewalNoticeDays: 30, terminationNoticeDays: 60,
    terminationTerms: null, confirmedAt: "2026-11-03T12:00:00Z" } };
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const session = { getContractDocument: vi.fn(), downloadContractDocument: vi.fn(), signContract: vi.fn(),
  session: null as null | { actor: { displayName: string; memberships?: { kind: string; organizationType: string;
    jobTitle?: string | null }[] } } };
vi.mock("@/components/auth/AirlineSessionProvider", () => ({ useAirlineSession: () => session }));

beforeEach(() => {
  session.getContractDocument.mockResolvedValue(document);
  session.downloadContractDocument.mockResolvedValue(new Blob(["%PDF-"], { type: "application/pdf" }));
  session.signContract.mockResolvedValue({ ...document, signableBy: null, signedOn: "2026-10-26", signatures: [
    { party: "Airline", signerName: "Luis Marte", signerTitle: "Director", signedAt: "2026-10-26T12:00:00Z", documentSha256: sha,
      hasDrawnSignature: true },
    { party: "Aviam", signerName: "Ana Pérez", signerTitle: "Gerente", signedAt: "2026-10-27T12:00:00Z", documentSha256: sha,
      hasDrawnSignature: true }] });
  // jsdom has no canvas: a minimal 2D context lets the signature pad record strokes.
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
    lineTo: vi.fn(), stroke: vi.fn() })) as unknown as HTMLCanvasElement["getContext"];
  HTMLCanvasElement.prototype.toDataURL = vi.fn(() => png);
  URL.createObjectURL = vi.fn(() => "blob:contract");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("downloads the PDF and signs for the airline over the content hash with a stable key", async () => {
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  expect(await screen.findByText("Pendiente de firma")).toBeInTheDocument();
  expect(screen.getByText("Contrafirma después de su aerolínea")).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Vigencia y renovación" })).toHaveTextContent("Renovación automática por 12 meses");
  fireEvent.click(screen.getByRole("button", { name: "Descargar PDF" }));
  await waitFor(() => expect(session.downloadContractDocument).toHaveBeenCalledWith("v-1"));

  fireEvent.click(screen.getByRole("button", { name: "Acepto y firmo" }));
  expect(screen.getByRole("status")).toHaveTextContent("Escriba su nombre completo y cargo");
  fireEvent.change(screen.getByLabelText("Nombre completo de quien firma"), { target: { value: "Luis Marte" } });
  fireEvent.change(screen.getByLabelText("Cargo"), { target: { value: "Director" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Acepto y firmo" }));
  expect(screen.getByRole("status")).toHaveTextContent("dibuje su firma");
  const pad = screen.getByRole("img", { name: "Firma" });
  fireEvent.pointerDown(pad, { clientX: 10, clientY: 10, pointerId: 1 });
  fireEvent.pointerMove(pad, { clientX: 40, clientY: 30, pointerId: 1 });
  fireEvent.pointerUp(pad, { pointerId: 1 });
  expect(screen.getByText("Firma registrada.")).toBeInTheDocument();
  session.signContract.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fireEvent.click(screen.getByRole("button", { name: "Acepto y firmo" }));
  await waitFor(() => expect(session.signContract).toHaveBeenCalledTimes(1));
  const key = session.signContract.mock.calls[0]![5];
  fireEvent.click(await screen.findByRole("button", { name: "Acepto y firmo" }));
  await screen.findByText("Firmado por ambas partes el 2026-10-26.");
  expect(session.signContract).toHaveBeenLastCalledWith("v-1", "Luis Marte", "Director", sha, png, key);
  expect(screen.queryByRole("button", { name: "Acepto y firmo" })).not.toBeInTheDocument();
});

// N18: the airline accepts the contract before drawing its signature, as AVIAM countersigns, and only the form's own
// button is primary: «Borrar firma» keeps the secondary look of the signature pad.
it("asks for the acceptance before the drawn signature and keeps «Borrar firma» secondary (N18)", async () => {
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  const submit = await screen.findByRole("button", { name: "Acepto y firmo" });
  const controls = [...submit.closest("form")!.querySelectorAll("input, canvas, button")].map(control =>
    control instanceof HTMLCanvasElement ? "firma"
      : control instanceof HTMLInputElement ? control.type === "checkbox" ? "casilla" : control.labels?.[0]?.textContent
        : control.textContent);
  expect(controls).toEqual(["Nombre completo de quien firma", "Cargo", "casilla", "firma", "Borrar firma", "Acepto y firmo"]);
  fireEvent.click(submit);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Escriba su nombre completo y cargo, confirme que acepta el contrato y dibuje su firma.");

  expect(portalDeclarations(submit)).toContain(PRIMARY_BUTTON);
  expect(portalDeclarations(screen.getByRole("button", { name: "Borrar firma" }))).not.toContain(PRIMARY_BUTTON);
  for (const label of ["Nombre completo de quien firma", "Cargo"])
    expect(portalDeclarations(screen.getByLabelText(label))).toEqual(expect.arrayContaining(FIELD));
  expect(portalDeclarations(screen.getByRole("checkbox"))).not.toContain(FIELD[0]);
});

it("waits for Contratos to fix the validity before offering the signature", async () => {
  session.getContractDocument.mockResolvedValueOnce({ ...document, validity: null, signableBy: null });
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  expect(await screen.findByText(/Contratos está fijando la vigencia/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Acepto y firmo" })).not.toBeInTheDocument();
});

it("hides the form once the airline signed and explains a foreign version", async () => {
  session.getContractDocument.mockRejectedValueOnce(new ElevantApiError({ kind: "http", status: 403, title: "Forbidden" }));
  render(<AirlineContractSignature versionId="v-2" fileName="x.pdf" />);
  expect(await screen.findByRole("status")).toHaveTextContent("Su cuenta no puede firmar este contrato.");
  expect(screen.queryByRole("button", { name: "Acepto y firmo" })).not.toBeInTheDocument();
});

it("prints the official PDF from a hidden frame instead of the web page", async () => {
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  fireEvent.click(await screen.findByRole("button", { name: "Imprimir" }));
  await waitFor(() => expect(session.downloadContractDocument).toHaveBeenCalledWith("v-1"));
  const frame = await waitFor(() => {
    const element = window.document.querySelector<HTMLIFrameElement>("iframe[title^='Impresión']");
    expect(element).not.toBeNull();
    return element!;
  });
  expect(frame.getAttribute("src")).toBe("blob:contract");
  expect(frame).toHaveAttribute("aria-hidden", "true");
});

it("explains a failed download without leaving the buttons disabled", async () => {
  session.downloadContractDocument.mockRejectedValueOnce(new ElevantApiError({ kind: "http", status: 404 }));
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  fireEvent.click(await screen.findByRole("button", { name: "Descargar PDF" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("ya no está disponible");
  expect(screen.getByRole("button", { name: "Descargar PDF" })).toBeEnabled();
});

it("tells a user who cannot sign who signs for the airline (2-N20)", async () => {
  session.getContractDocument.mockResolvedValueOnce({ ...document, signableBy: null });
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  expect(await screen.findByText(/Solo sus representantes y firmantes firman/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Acepto y firmo" })).not.toBeInTheDocument();
  // A refused signature is explained by its code, never by the server title.
  expect(contractProblem(new ElevantApiError({ kind: "http", status: 403, title: "Raw title", code: "signer_required" })))
    .toMatch(/Solo los representantes y los firmantes de su aerolínea firman el contrato/);
});

it("fills the signer with the signed-in representative, says so, and lets it be corrected", async () => {
  session.session = { actor: { displayName: "Luis Marte" } };
  try {
    render(<AirlineContractSignature versionId="v-1" fileName="CTR-2026-0001.pdf" />);
    const name = await screen.findByLabelText("Nombre completo de quien firma");
    expect(name).toHaveValue("Luis Marte");
    expect(name).toHaveAccessibleDescription("Tomado de su sesión; puede corregirlo.");
    expect(screen.getByLabelText("Cargo")).toHaveValue("");
    fireEvent.change(name, { target: { value: "Luis A. Marte" } });
    expect(name).toHaveValue("Luis A. Marte");
    expect(screen.queryByText("Tomado de su sesión; puede corregirlo.")).not.toBeInTheDocument();
  } finally {
    session.session = null;
  }
});

it("fills the cargo from the access request through the airline membership, says so, and lets it be corrected", async () => {
  session.session = { actor: { displayName: "Luis Marte", memberships: [
    { kind: "internal_staff", organizationType: "aviam_operator", jobTitle: "Otro cargo" },
    { kind: "airline_client", organizationType: "airline_customer", jobTitle: "Director de estación" }] } };
  try {
    render(<AirlineContractSignature versionId="v-1" fileName="CTR-2026-0001.pdf" />);
    const title = await screen.findByLabelText("Cargo");
    expect(title).toHaveValue("Director de estación");
    expect(title).toHaveAccessibleDescription("Tomado de su solicitud; puede corregirlo.");
    fireEvent.change(title, { target: { value: "Director general" } });
    expect(screen.queryByText("Tomado de su solicitud; puede corregirlo.")).not.toBeInTheDocument();
  } finally {
    session.session = null;
  }
});

it("names each invalid field with the access request's rules and marks it aria-invalid (16-dic)", async () => {
  render(<AirlineContractSignature versionId="v-1" fileName="contrato-CT-001-v1.pdf" />);
  const name = await screen.findByLabelText("Nombre completo de quien firma");
  const title = screen.getByLabelText("Cargo");
  expect(name).not.toHaveAttribute("aria-invalid");
  fireEvent.click(screen.getByRole("button", { name: "Acepto y firmo" }));
  expect(name).toHaveAttribute("aria-invalid", "true");
  expect(name).toHaveAccessibleDescription("Escriba su nombre completo.");
  expect(title).toHaveAccessibleDescription("Escriba su cargo.");

  fireEvent.change(name, { target: { value: "Lu" } });
  expect(name).toHaveAccessibleDescription("El nombre debe tener entre 3 y 160 caracteres.");
  fireEvent.change(name, { target: { value: "Luis Marte 2" } });
  expect(name).toHaveAccessibleDescription(/solo puede contener letras/);
  fireEvent.change(title, { target: { value: "## $$" } });
  expect(title).toHaveAttribute("aria-invalid", "true");
  expect(title).toHaveAccessibleDescription("Ingrese un cargo válido, sin símbolos especiales.");

  fireEvent.change(name, { target: { value: "María O’Neil-Núñez" } });
  fireEvent.change(title, { target: { value: "VP Finanzas & Administración" } });
  expect(name).not.toHaveAttribute("aria-invalid");
  expect(title).not.toHaveAttribute("aria-invalid");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Acepto y firmo" }));
  // Valid fields but no drawn signature: nothing is sent.
  expect(session.signContract).not.toHaveBeenCalled();
  // The server applies the same rules and its code is explained in Spanish.
  expect(contractProblem(new ElevantApiError({ kind: "http", status: 400, title: "Raw", code: "signer_format_invalid" })))
    .toMatch(/Revise el nombre y el cargo de quien firma/);
});
