import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import NotFound, { metadata } from "@/app/not-found";

// CN-72: la página 404 del sitio público está en español y lleva de vuelta a inicio.
it("tells the visitor in Spanish that the page does not exist and links back home (CN-72)", () => {
  render(<NotFound />);
  expect(screen.getByRole("heading", { level: 1, name: "No encontramos esta página." })).toBeInTheDocument();
  expect(screen.getByText("Error 404 · Página no encontrada")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Volver al inicio" })).toHaveAttribute("href", "/");
  expect(screen.getByRole("link", { name: "Acceso de aerolíneas" })).toHaveAttribute("href", "/login");
  expect(document.body).not.toHaveTextContent(/could not be found|not found/i);
  expect(metadata.title).toBe("Página no encontrada");
});
