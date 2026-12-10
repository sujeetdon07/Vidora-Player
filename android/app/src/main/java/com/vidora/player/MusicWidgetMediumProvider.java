package com.vidora.player;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/**
 * Medium (4x1) Home-Screen Music Widget Provider.
 */
public class MusicWidgetMediumProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        MusicWidgetHelper.updateWidgetsForProvider(
            context,
            appWidgetManager,
            appWidgetIds,
            MusicWidgetHelper.WidgetSize.MEDIUM
        );
    }

    @Override
    public void onAppWidgetOptionsChanged(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId,
        Bundle newOptions
    ) {
        MusicWidgetHelper.updateWidgetsForProvider(
            context,
            appWidgetManager,
            new int[]{ appWidgetId },
            MusicWidgetHelper.WidgetSize.MEDIUM
        );
    }
}
