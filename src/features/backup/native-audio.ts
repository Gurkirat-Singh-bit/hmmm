/**
 * @file native-audio.ts
 * @description Reads and restores backup audio inside the app-owned recording filesystem.
 * @author Gurkirat Singh
 * @license MIT
 */

import { File } from "expo-file-system";
import type { AudioAsset } from "../domain/contracts";
import { domainError } from "../domain/errors";
import {
  captureAudioDirectory,
  isAppOwnedAudioUri,
  validateAudioAsset,
} from "../capture/recording/audio-storage";
import { CAPTURE_BACKUP_ID } from "./config";
import { decodeBytes } from "./encoding";
import type { BackupAudioSource } from "./sync";

function localAudio(asset: AudioAsset) {
  if (!isAppOwnedAudioUri(asset.uri))
    throw domainError(
      "permission-denied",
      "github-backup",
      "The recording is outside Hmmmidea audio storage.",
    );
  return new File(asset.uri);
}

export const nativeBackupAudio: BackupAudioSource = {
  async fingerprint(asset) {
    const file = localAudio(asset);
    const md5 = file.md5;
    if (!file.exists || file.size !== asset.byteLength || !md5)
      throw domainError(
        "not-found",
        "github-backup",
        "The source audio is missing or unreadable.",
      );
    return `${file.size}:${md5}`;
  },
  read: (asset) => localAudio(asset).base64(),
};

export async function writeBackupAudio(
  id: string,
  asset: Omit<AudioAsset, "uri">,
  content: string,
) {
  if (!CAPTURE_BACKUP_ID.test(id) || !/^[a-z0-9]{1,10}$/.test(asset.container))
    throw domainError(
      "unsupported",
      "github-backup",
      "The backup contains invalid audio metadata.",
    );
  const expectedLength = Math.ceil(asset.byteLength / 3) * 4;
  if (content.length !== expectedLength)
    throw domainError(
      "invalid-provider-output",
      "github-backup",
      "The audio file does not match its backup metadata.",
    );
  const bytes = decodeBytes(content);
  if (bytes.length !== asset.byteLength)
    throw domainError(
      "invalid-provider-output",
      "github-backup",
      "The audio file does not match its backup metadata.",
    );
  const directory = captureAudioDirectory();
  // A unique owned path keeps an interrupted restore from replacing another recording.
  const file = new File(
    directory,
    `${id}-restored-${Date.now().toString(36)}.${asset.container}`,
  );
  const discard = () => {
    if (file.exists) file.delete();
  };
  try {
    file.create();
    await file.write(bytes);
    return { asset: validateAudioAsset({ ...asset, uri: file.uri }), discard };
  } catch (error) {
    discard();
    throw error;
  }
}
