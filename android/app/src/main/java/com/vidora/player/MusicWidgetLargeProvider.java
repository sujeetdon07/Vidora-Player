package com.vidora.player;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/**
 * Large (4x2) Home-Screen Music Widget Provider.
 */
public class MusicWidgetLargeProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        MusicWidgetHelper.updateWidgetsForProvider(
            context,
            appWidgetManager,
            appWidgetIds,
            MusicWidgetHelper.WidgetSize.LARGE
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
            MusicWidgetHelper.WidgetSize.LARGE
        );
    }
}
