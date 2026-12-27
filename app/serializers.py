from rest_framework import serializers


class HoldRequestSerializer(serializers.Serializer):
    event_id = serializers.IntegerField(min_value=1)
    seat_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        min_length=1,
        max_length=6,
        allow_empty=False,
    )
