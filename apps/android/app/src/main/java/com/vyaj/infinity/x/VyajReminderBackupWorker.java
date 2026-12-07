package com.vyaj.infinity.x;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * Privacy-safe background WorkManager job for 5-hour backup catch-up and IST promise reminders.
 * Lock-screen visibility is strictly VISIBILITY_PRIVATE — never exposes customer names or amounts.
 */
public final class VyajReminderBackupWorker extends Worker {
    public static final String CHANNEL_ID = "vyaj_reminders_private_v1";
    public static final String KEY_DUE_COUNT = "pending_due_count";

    public VyajReminderBackupWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        int dueCount = getInputData().getInt(KEY_DUE_COUNT, 0);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return Result.success();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "व्याज स्मरणपत्र व बॅकअप",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            ch.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);
            nm.createNotificationChannel(ch);
        }

        String text = dueCount > 0
            ? "प्रलंबित स्मरणपत्रे व सुरक्षित बॅकअप तपासण्यासाठी ॲप उघडा."
            : "नियमित ५-तास बॅकअप व हिशोब तपासणीसाठी ॲप उघडा.";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("व्याज — स्मरणपत्र")
            .setContentText(text)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true);

        try {
            nm.notify(1042, builder.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS permission not granted on Android 13+; fail safely without crash.
        }
        return Result.success();
    }
}
