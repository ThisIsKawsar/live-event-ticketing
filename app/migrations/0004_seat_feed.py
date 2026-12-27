
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('app', '0003_processedwebhook_booking_organizer_issue_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='event',
            name='seat_seq',
            field=models.PositiveBigIntegerField(default=0),
        ),
        migrations.AddField(
            model_name='hold',
            name='seat_ids',
            field=models.JSONField(default=list),
        ),
        migrations.AddField(
            model_name='seat',
            name='changed_seq',
            field=models.PositiveBigIntegerField(default=0),
        ),
        migrations.AlterField(
            model_name='bookingseat',
            name='seat',
            field=models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to='app.seat'),
        ),
        migrations.AddIndex(
            model_name='seat',
            index=models.Index(fields=['event', 'changed_seq'], name='app_seat_event_i_309a97_idx'),
        ),
        migrations.AddConstraint(
            model_name='bookingseat',
            constraint=models.UniqueConstraint(fields=('booking', 'seat'), name='one_row_per_seat_in_booking'),
        ),
    ]
