import type { APIRoute } from "astro";
import { getInstallationAccessToken } from "../../lib/github-bot";

export const prerender = false;

const OWNER = "tomascaruso-hub";
const REPO = "ergo-v2";

export const GET: APIRoute = async ({ url }) => {
  try {
    // Obtener token de instalación del Bot
    const token = await getInstallationAccessToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Ergo-Admin-Bot",
      "Content-Type": "application/json",
    };

    // Obtener el SHA de la rama base ('master')
    const refRes = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/git/ref/heads/master`,
      { headers },
    );
    if (!refRes.ok) {
      throw new Error(
        `Error obteniendo la rama base main: ${await refRes.text()}`,
      );
    }
    const refData = (await refRes.json()) as { object: { sha: string } };
    const baseSha = refData.object.sha;

    // Crear una rama única para la contribución
    const branchName = `aporte/test-${Date.now()}`;
    const createBranchRes = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/git/refs`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          ref: `refs/heads/${branchName}`,
          sha: baseSha,
        }),
      },
    );
    if (!createBranchRes.ok) {
      throw new Error(`Error creando la rama: ${await createBranchRes.text()}`);
    }

    // Crear un archivo en la nueva rama asignando autor y committer (bot)
    const filePath = `src/content/aportes/prueba-${Date.now()}.md`;
    const contentBase64 = btoa(
      "# Aporte de prueba\n\nContenido generado automáticamente por el bot de Ergo.",
    );

    const createFileRes = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/contents/${filePath}`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: "docs: nuevo aporte de estudiante (bot test)",
          content: contentBase64,
          branch: branchName,
          author: {
            name: "Estudiante Ejemplo",
            email: "estudiante@unc.edu.ar",
          },
          committer: {
            name: "Ergo Bot",
            email: "bot@ergonotes.com",
          },
        }),
      },
    );
    if (!createFileRes.ok) {
      throw new Error(`Error creando archivo: ${await createFileRes.text()}`);
    }

    // Abrir Pull Request
    const prRes = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/pulls`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: "Aporte: Documentación de prueba",
          head: branchName,
          base: "master",
          body: "Este Pull Request fue creado automáticamente desde el servidor local utilizando el Bot de GitHub App.",
        }),
      },
    );
    if (!prRes.ok) {
      throw new Error(`Error abriendo Pull Request: ${await prRes.text()}`);
    }

    const prData = (await prRes.json()) as { html_url: string; number: number };

    return new Response(
      JSON.stringify({
        success: true,
        branch: branchName,
        pullRequestUrl: prData.html_url,
        prNumber: prData.number,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err.message }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
};
