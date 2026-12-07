import { API_BASE_URL } from "@/src/config";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const incomingFormData = await req.formData();
    const authHeader = req.headers.get("authorization");

    // Rebuild FormData with materialized Blob bytes so Node fetch forwards the exact file content
    const outgoingFormData = new FormData();
    for (const [key, value] of incomingFormData.entries()) {
      if (value instanceof File) {
        const buffer = await value.arrayBuffer();
        console.log(
          `[store-session-recording] field=${key} name=${value.name} size=${buffer.byteLength} type=${value.type}`
        );
        if (buffer.byteLength === 0) {
          return NextResponse.json(
            {
              success: false,
              message: "Uploaded recording file is empty (0 bytes).",
            },
            { status: 400 }
          );
        }
        const blob = new Blob([buffer], {
          type: value.type || "audio/webm",
        });
        outgoingFormData.append(key, blob, value.name);
      } else {
        outgoingFormData.append(key, value);
      }
    }

    const backendUrl = `${API_BASE_URL}store-session-recording`;
    console.log("[store-session-recording] Forwarding POST:", {
      backendUrl,
      hasAuthHeader: Boolean(authHeader),
      fields: Array.from(outgoingFormData.entries()).map(([k, v]) =>
        v instanceof Blob
          ? { key: k, type: "Blob/File", size: v.size, mimeType: v.type }
          : { key: k, value: v }
      ),
    });

    const backendRes = await fetch(backendUrl, {
      method: "POST",
      headers: {
        Accept: "*/*",
        "User-Agent": "PostmanRuntime/7.39.0",
        ...(authHeader ? { Authorization: authHeader } : {}),
      },
      body: outgoingFormData,
    });

    const contentType = backendRes.headers.get("content-type") || "";
    let data;

    if (contentType.includes("application/json")) {
      data = await backendRes.json();
    } else {
      const text = await backendRes.text();
      console.error("[store-session-recording] Non-JSON backend response:", {
        status: backendRes.status,
        text,
      });
      return NextResponse.json(
        { success: false, message: text },
        { status: backendRes.status }
      );
    }

    console.log("[store-session-recording] Backend response:", {
      status: backendRes.status,
      data,
    });

    return NextResponse.json(data, { status: backendRes.status });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || "Upload failed" },
      { status: 500 }
    );
  }
}
