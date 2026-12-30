package org.example.keytomotest;

import android.app.Activity;
import android.os.Bundle;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.view.View;
import android.view.autofill.AutofillManager;
import android.text.InputType;

// Disposable login surface. No permissions, networking, logging, or persistence.
public class PreviewLogin extends Activity {
  private boolean sawOffer;
  private boolean resumed;
  @Override protected void onResume() {
    super.onResume();
    resumed = true;
    android.util.Log.i("KeyTomoTest", "test form resumed");
  }
  @Override protected void onPause() {
    resumed = false;
    super.onPause();
  }
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    android.util.Log.i("KeyTomoTest", "test form created");
    LinearLayout column = new LinearLayout(this);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(32, 160, 32, 32);
    EditText username = field(column, "Test username", View.AUTOFILL_HINT_USERNAME, 0);
    EditText password = field(column, "Test password", View.AUTOFILL_HINT_PASSWORD, InputType.TYPE_TEXT_VARIATION_PASSWORD);
    android.widget.TextView result = new android.widget.TextView(this);
    column.addView(result);
    result.setText("Both test fields untouched");
    android.text.TextWatcher verifier = new android.text.TextWatcher() {
      private boolean everReceivedInput;
      public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
      public void onTextChanged(CharSequence s,int start,int before,int count) {}
      public void afterTextChanged(android.text.Editable s) {
        if (username.length() != 0 || password.length() != 0) everReceivedInput = true;
        boolean userOk = "fixture".contentEquals(username.getText());
        boolean passOk = "sample-only-764".contentEquals(password.getText());
        android.util.Log.i("KeyTomoTest", "username matches=" + userOk + " password matches=" + passOk);
        result.setText(userOk && passOk ? "Both test fields match" :
          everReceivedInput ? "Unexpected input observed" : "Both test fields untouched");
      }
    };
    username.addTextChangedListener(verifier);
    password.addTextChangedListener(verifier);
    setContentView(column);
    username.setFocusableInTouchMode(true);
    username.requestFocus();
    AutofillManager manager = getSystemService(AutofillManager.class);
    android.util.Log.i("KeyTomoTest","service enabled="+manager.isEnabled());
    manager.registerCallback(new AutofillManager.AutofillCallback() {
      @Override public void onAutofillEvent(View view, int event) {
        if (event == AutofillManager.AutofillCallback.EVENT_INPUT_SHOWN) sawOffer = true;
        android.util.Log.i("KeyTomoTest","autofill event "+event);
      }
    });
    // Do not replace a live system authentication request with a second manual one.
    username.postDelayed(() -> {
      if (!sawOffer && resumed && username.isFocused() && hasWindowFocus()) {
        android.util.Log.i("KeyTomoTest","single fallback request");
        manager.requestAutofill(username);
      }
    }, 5000);
  }
  private EditText field(LinearLayout parent, String hint, String purpose, int variation) {
    EditText input = new EditText(this);
    input.setId(purpose.equals(View.AUTOFILL_HINT_PASSWORD) ? R.id.login_password : R.id.login_username);
    input.setInputType(InputType.TYPE_CLASS_TEXT | variation);
    input.setSingleLine(true);
    input.setHint(hint);
    if (purpose.equals(View.AUTOFILL_HINT_USERNAME)) input.setAutofillHints(purpose,View.AUTOFILL_HINT_EMAIL_ADDRESS);
    else input.setAutofillHints(purpose);
    input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES);
    parent.addView(input);
    return input;
  }
}
