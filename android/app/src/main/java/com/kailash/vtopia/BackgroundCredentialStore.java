package com.kailash.vtopia;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * Stores VTOP background-sync credentials encrypted with an Android Keystore AES-256-GCM key.
 */
public final class BackgroundCredentialStore {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "vtopia_bg_sync_aes_v1";
    private static final String PREFS_NAME = "vtopia_bg_secure_creds";
    private static final String KEY_IV = "cred_iv";
    private static final String KEY_CIPHER = "cred_cipher";
    private static final byte[] AAD = "vtopia-bg-creds-v1".getBytes(StandardCharsets.UTF_8);

    public static final class Credentials {
        public final String username;
        public final String password;
        public final String semesterId;
        public final String apiBase;

        public Credentials(String username, String password, String semesterId, String apiBase) {
            this.username = username;
            this.password = password;
            this.semesterId = semesterId;
            this.apiBase = apiBase;
        }
    }

    private BackgroundCredentialStore() {}

    private static SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    public static synchronized boolean save(
        Context context,
        String username,
        String password,
        String semesterId,
        String apiBase
    ) {
        if (context == null || username == null || username.trim().isEmpty() || password == null || password.isEmpty()) {
            return false;
        }
        try {
            JSONObject payload = new JSONObject();
            payload.put("username", username.trim().toUpperCase());
            payload.put("password", password);
            payload.put("semesterId", semesterId != null ? semesterId.trim() : "");
            payload.put(
                "apiBase",
                apiBase != null && !apiBase.trim().isEmpty()
                    ? apiBase.trim().replaceAll("/+$", "")
                    : "https://vtopia-chennai.vercel.app"
            );

            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            cipher.updateAAD(AAD);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8));

            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putString(KEY_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString(KEY_CIPHER, Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static synchronized Credentials load(Context context) {
        if (context == null) return null;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String ivStr = prefs.getString(KEY_IV, null);
        String cipherStr = prefs.getString(KEY_CIPHER, null);
        if (ivStr == null || cipherStr == null) return null;

        try {
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (!(entry instanceof KeyStore.SecretKeyEntry)) return null;
            SecretKey key = ((KeyStore.SecretKeyEntry) entry).getSecretKey();

            byte[] iv = Base64.decode(ivStr, Base64.NO_WRAP);
            byte[] encrypted = Base64.decode(cipherStr, Base64.NO_WRAP);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(AAD);
            byte[] decrypted = cipher.doFinal(encrypted);
            JSONObject obj = new JSONObject(new String(decrypted, StandardCharsets.UTF_8));

            String username = obj.optString("username", "").trim();
            String password = obj.optString("password", "");
            if (username.isEmpty() || password.isEmpty()) return null;
            return new Credentials(
                username,
                password,
                obj.optString("semesterId", "").trim(),
                obj.optString("apiBase", "https://vtopia-chennai.vercel.app").trim()
            );
        } catch (Exception e) {
            return null;
        }
    }

    public static synchronized boolean hasCredentials(Context context) {
        if (context == null) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.contains(KEY_IV) && prefs.contains(KEY_CIPHER);
    }

    public static synchronized void updateSemester(Context context, String semesterId) {
        if (context == null || semesterId == null || semesterId.trim().isEmpty()) return;
        Credentials existing = load(context);
        if (existing == null) return;
        if (semesterId.trim().equals(existing.semesterId)) return;
        save(context, existing.username, existing.password, semesterId.trim(), existing.apiBase);
    }

    public static synchronized void clear(Context context) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().clear().apply();
    }
}
