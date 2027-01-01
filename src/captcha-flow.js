// Keep a typed answer paired with its own session/image. Manual mode never
// invokes the reader, including after a rejected answer or an expired image.
export async function prepareVerification({
  challenge,
  answer,
  manual,
  load,
  read,
  now = Date.now,
  maxAutoAttempts = 1,
  allowBorderline = false,
}) {
  const reusable = challenge && challenge.expiresAt > now();
  let active = reusable ? challenge : await load();
  const typed = reusable ? answer.trim() : "";
  if (manual) {
    if (!reusable || !/^[A-Z0-9]{6}$/i.test(typed))
      return { challenge: active, needsManual: true };
    return { challenge: active, answer: typed.toUpperCase() };
  }
  const attempts = Math.max(1, maxAutoAttempts);
  for (let attempt = 0; attempt < attempts; attempt++) {
    let prediction;
    try {
      prediction = await read(active.image);
    } catch {
      // A failed reader still leaves the image available for manual entry or silent refresh.
    }
    const valid = Boolean(
      prediction?.text && /^[A-Z0-9]{6}$/i.test(prediction.text),
    );
    if (valid && prediction.reliable) {
      return { challenge: active, answer: prediction.text.toUpperCase() };
    }
    if (
      attempt === attempts - 1 &&
      allowBorderline &&
      valid &&
      prediction.borderline
    ) {
      return {
        challenge: active,
        answer: prediction.text.toUpperCase(),
        borderline: true,
      };
    }
    if (attempt + 1 < attempts) {
      active = await load();
    }
  }
  return { challenge: active, needsManual: true };
}
