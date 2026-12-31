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
  private EditText codeToFocus;
  @Override public void onWindowFocusChanged(boolean focused) {
    super.onWindowFocusChanged(focused);
    if (!focused || codeToFocus == null) return;
    EditText field = codeToFocus;
    codeToFocus = null;
    field.post(() -> {
      if (resumed && hasWindowFocus()) {
        boolean accepted = field.requestFocus();
        android.util.Log.i("KeyTomoTest","code focus request="+accepted);
      }
    });
  }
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
    if (getIntent().getBooleanExtra("oneTime",false)) {
      showCodeField(column);
      return;
    }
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
  private void showCodeField(LinearLayout column) {
    EditText code = field(column, "Authenticator", "2faAppOTPCode", 0);
    code.setId(R.id.login_code);
    code.setInputType(InputType.TYPE_CLASS_NUMBER);
    android.widget.TextView status = new android.widget.TextView(this);
    column.addView(status);
    status.setText("Waiting for code");
    code.addTextChangedListener(new android.text.TextWatcher() {
      public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
      public void onTextChanged(CharSequence s,int start,int before,int count) {}
      public void afterTextChanged(android.text.Editable text) {
        status.setText(matchesCode(text) ? "Test code matched" : "Unexpected input observed");
      }
    });
    code.setFocusableInTouchMode(true);
    codeToFocus = code;
    setContentView(column);
    AutofillManager manager=getSystemService(AutofillManager.class);
    manager.registerCallback(new AutofillManager.AutofillCallback() {
      @Override public void onAutofillEvent(View view,int event) {
        if (event==AutofillManager.AutofillCallback.EVENT_INPUT_SHOWN) sawOffer=true;
        android.util.Log.i("KeyTomoTest","code autofill event "+event);
      }
    });
    code.setOnFocusChangeListener((view, focused) -> {
      if (focused) android.util.Log.i("KeyTomoTest","code field focused");
    });
    code.setOnClickListener(view -> android.util.Log.i("KeyTomoTest","code field clicked"));
    // The initial focus may already have been granted before the listener
    // was registered. Observe the live field, including that case.
    code.postDelayed(() -> {
      android.util.Log.i("KeyTomoTest","code state focus="+code.isFocused()+
          " window="+hasWindowFocus()+" enabled="+manager.isEnabled()+" offered="+sawOffer);
      if (!sawOffer && resumed && code.isFocused() && hasWindowFocus()) {
        android.util.Log.i("KeyTomoTest","single fallback request");
        manager.requestAutofill(code);
      }
    },8000);
  }
  // Public RFC 6238 sample, local test only. No code or seed in logging.
  private boolean matchesCode(CharSequence value) {
    try {
      javax.crypto.Mac h=javax.crypto.Mac.getInstance("HmacSHA1");
      byte[] sample="12345678901234567890".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
      h.init(new javax.crypto.spec.SecretKeySpec(sample,"HmacSHA1"));
      byte[] result=h.doFinal(java.nio.ByteBuffer.allocate(8).putLong(System.currentTimeMillis()/30000L).array());
      int offset=result[result.length-1]&15;
      int number=java.nio.ByteBuffer.wrap(result).getInt(offset)&0x7fffffff;
      return String.format(java.util.Locale.ROOT,"%06d",number%1000000).contentEquals(value);
    } catch (java.security.GeneralSecurityException ignored) { return false; }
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
