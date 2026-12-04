package com.kailash.vtopia;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class TodoReminderReceiver extends BroadcastReceiver {
    public static final String EXTRA_TODO_ID = "todo_id";
    public static final String EXTRA_TODO_TEXT = "todo_text";
    public static final String EXTRA_TODO_COURSE = "todo_course";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String id = intent.getStringExtra(EXTRA_TODO_ID);
        String text = intent.getStringExtra(EXTRA_TODO_TEXT);
        String course = intent.getStringExtra(EXTRA_TODO_COURSE);
        SyncNotificationHelper.showTodoReminder(context, id, text, course);
    }
}
