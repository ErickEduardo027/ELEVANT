import type { Metadata } from "next";
import Link from "next/link";

import { BrandMark } from "@/components/marketing/BrandMark";

import styles from "./not-found.module.css";

// CN-72: la página 404 del sitio público habla en español, con el estilo del sitio y un camino a inicio.
export const metadata: Metadata = {
  title: "Página no encontrada",
  description: "La dirección solicitada no existe en ELEVANT.",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <BrandMark />
        <section className={styles.body} aria-labelledby="not-found-title">
          <p className="eyebrow">Error 404 · Página no encontrada</p>
          <h1 id="not-found-title">No encontramos esta página.</h1>
          <p className={styles.lead}>
            La dirección puede estar mal escrita o haber dejado de existir. Vuelva al inicio o entre al
            portal de su aerolínea.
          </p>
          <div className={styles.actions}>
            <Link className="button" href="/">Volver al inicio</Link>
            <Link className="button button--secondary" href="/login">Acceso de aerolíneas</Link>
          </div>
        </section>
      </div>
    </main>
  );
}
