package org.cloutyskies.goodpalantir;

import android.app.Application;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;

/**
 * Starts the default Firebase app when google-services.json was not packaged.
 *
 * The Firebase Authentication Capacitor plugin asks for FirebaseApp during
 * Capacitor startup, so a build without the downloaded google-services.json
 * would otherwise crash before the web shell paints. With google-services.json
 * present, FirebaseInitProvider has already created the default app and this
 * class leaves it alone. Google sign-in still needs a real google-services.json;
 * email, anonymous accounts and Firestore work from these public project values.
 */
public class GoodPalantirApp extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        if (!FirebaseApp.getApps(this).isEmpty()) return;
        FirebaseOptions options = new FirebaseOptions.Builder()
            .setApiKey(getString(R.string.firebase_default_api_key))
            .setApplicationId(getString(R.string.firebase_default_app_id))
            .setProjectId(getString(R.string.firebase_default_project_id))
            .setStorageBucket(getString(R.string.firebase_default_storage_bucket))
            .setGcmSenderId(getString(R.string.firebase_default_gcm_sender_id))
            .build();
        FirebaseApp.initializeApp(this, options);
    }
}
