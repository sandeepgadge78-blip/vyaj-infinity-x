package com.vyaj.infinity.x;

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

/**
 * Hardware-backed Android Keystore AES-256-GCM vault bound to strong Biometric authentication.
 * Stores only encrypted ciphertext + IV in app-private SharedPreferences; never plaintext PIN.
 */
public final class KeystoreSecretVault {
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "vyaj_infinity_x_biometric_pin_v1";
    private static final String PREFS = "vyaj_biometric_vault_v1";
    private static final String KEY_IV = "iv";
    private static final String KEY_CT = "ct";

    private KeystoreSecretVault() {}

    public static boolean hasEnrolledSecret(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return p.contains(KEY_IV) && p.contains(KEY_CT);
    }

    public static boolean clear(Context ctx) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        try {
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) {
                ks.deleteEntry(KEY_ALIAS);
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .build();
        gen.init(spec);
        return gen.generateKey();
    }

    public static Cipher createEncryptCipher() throws Exception {
        SecretKey key = getOrCreateKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        return cipher;
    }

    public static Cipher createDecryptCipher(Context ctx) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String ivB64 = p.getString(KEY_IV, null);
        if (ivB64 == null) throw new IllegalStateException("NO_BIOMETRIC_SECRET");
        byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
        SecretKey key = getOrCreateKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
        return cipher;
    }

    public static void saveEncrypted(Context ctx, Cipher authenticatedCipher, String secret) throws Exception {
        byte[] plain = secret.getBytes(StandardCharsets.UTF_8);
        byte[] ct = authenticatedCipher.doFinal(plain);
        byte[] iv = authenticatedCipher.getIV();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
            .putString(KEY_CT, Base64.encodeToString(ct, Base64.NO_WRAP))
            .apply();
    }

    public static String decryptSaved(Context ctx, Cipher authenticatedCipher) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String ctB64 = p.getString(KEY_CT, null);
        if (ctB64 == null) throw new IllegalStateException("NO_BIOMETRIC_SECRET");
        byte[] ct = Base64.decode(ctB64, Base64.NO_WRAP);
        byte[] plain = authenticatedCipher.doFinal(ct);
        return new String(plain, StandardCharsets.UTF_8);
    }
}
