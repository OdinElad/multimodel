package io.github.odinelad.multimodel;




public class DelegationService extends
        com.google.androidbrowserhelper.trusted.DelegationService {
    public DelegationService() {
        // Location permission goes through Android (app name in the prompt), not through the browser's
        // per-site prompt that shows the website address.
        // LocationHandler answers at once when the permission is already granted (see LocationHandler.java).
        registerExtraCommandHandler(new LocationHandler());
    }

    @Override
    public void onCreate() {
        super.onCreate();

        
    }
}

